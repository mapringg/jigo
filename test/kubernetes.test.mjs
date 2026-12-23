import { deepEqual, equal, match } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";

import { kubernetesProblems } from "../core/kubernetes.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const kustomization = (...lines) =>
  `apiVersion: kustomize.config.k8s.io/v1beta1\nkind: Kustomization\n${lines.join("\n")}\n`;
const service = (port, name = "shop") => `apiVersion: v1
kind: Service
metadata:
  name: ${name}
spec:
  type: NodePort
  ports:
    - port: 80
      ${port ? `nodePort: ${port}` : "targetPort: 80"}
`;
const PRINTER = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: printer
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: printer
          image: registry.test/printer:chrome-fix
        - name: chrome
          image: registry.test/browser:1
          volumeMounts:
            - mountPath: /dev/shm
              name: shm
      volumes:
        - name: shm
          emptyDir:
            medium: Memory
            sizeLimit: 1Gi
`;
const settings = (workloads) => JSON.stringify({ jigo: { kubernetes: { workloads } } });
const SHOP = {
  "package.json": settings({ printer: { replicas: 1, containers: ["chrome"] } }),
  "deploy/base/kustomization.yaml": kustomization("resources:", "  - printer.yaml"),
  "deploy/base/printer.yaml": PRINTER,
  "deploy/envs/dev/kustomization.yaml": kustomization("resources:", "  - ../../base", "  - service.yaml"),
  "deploy/envs/dev/service.yaml": service(30001),
  "deploy/envs/live/kustomization.yaml": kustomization("resources:", "  - ../../base", "  - service.yaml"),
  "deploy/envs/live/service.yaml": service(30002),
};

const problems = (t, files) => kubernetesProblems(tree(t, files));
const shop = (t, files) => problems(t, { ...SHOP, ...files });
const printer = (t, from, to) => {
  const text = PRINTER.replace(from, to);
  equal(text === PRINTER, false, String(from));
  return shop(t, { "deploy/base/printer.yaml": text });
};

test("passes sound manifests and says nothing without any", (t) => {
  deepEqual(shop(t, {}), []);
  deepEqual(
    problems(t, {
      "package.json": "{}",
      "compose.yaml": "services:\n  chrome:\n    image: chrome\n",
      "chart/templates/web.yaml": "apiVersion: v1\nkind: {{ .Values.kind }}\n",
    }),
    [],
  );
});

test("rejects a nodePort two environments share, in either layout", (t) => {
  deepEqual(shop(t, { "deploy/envs/live/service.yaml": service(30001) }), [
    "deploy/envs/live/service.yaml: Give deploy/envs/live a free nodePort; 30001 is already used by deploy/envs/dev.",
  ]);
  equal(problems(t, { "k8s/dev.yaml": service(30001), "k8s/live.yaml": service(30001) }).length, 1);
  const udp = service(30001).replace("- port: 80", "- port: 80\n      protocol: UDP");
  deepEqual(problems(t, { "k8s/tcp.yaml": service(30001), "k8s/udp.yaml": udp }), []);
});

test("follows a nodePort from a shared base through each environment's patches", (t) => {
  const env = (...patches) => kustomization("resources:", "  - ../base", ...patches);
  const base = {
    "k8s/base/kustomization.yaml": kustomization("resources:", "  - service.yaml"),
    "k8s/base/service.yaml": service(30001),
    "k8s/dev/kustomization.yaml": env(),
  };
  const live = (...patches) => problems(t, { ...base, "k8s/live/kustomization.yaml": env(...patches) });
  match(live().join("\n"), /30001 is already used by k8s\/dev/);
  const step = (port) => [
    "patches:",
    "  - target:",
    "      kind: Service",
    "      name: shop",
    "    patch: |-",
    "      - op: replace",
    "        path: /spec/ports/0/nodePort",
    `        value: ${port}`,
  ];
  deepEqual(live(...step(30002)), []);
  equal(live(...step(30001)).length, 1);
  const files = { ...base, "k8s/live/kustomization.yaml": env("patches:", "  - path: port.yaml") };
  deepEqual(problems(t, { ...files, "k8s/live/port.yaml": service(30002) }), []);
});

test("rejects an unset nodePort and a listed file that is missing or broken", (t) => {
  match(shop(t, { "deploy/envs/live/service.yaml": service() }).join("\n"), /live\/service\.yaml: Set nodePort/);
  const { "deploy/envs/live/service.yaml": _gone, ...rest } = SHOP;
  match(problems(t, rest).join("\n"), /live\/kustomization\.yaml: Add deploy\/envs\/live\/service\.yaml or stop/);
  match(shop(t, { "deploy/base/printer.yaml": `${PRINTER}  bad: [\n` }).join("\n"), /printer\.yaml: Fix the invalid/);
  const remote = kustomization("resources:", "  - https://example.test/a.yaml", "  - github.com/a/b?ref=v1");
  deepEqual(problems(t, { "k8s/kustomization.yaml": remote }), []);
});

test("holds every Chrome container to a large memory-backed /dev/shm", (t) => {
  match(printer(t, "mountPath: /dev/shm", "mountPath: /shm").join("\n"), /container chrome, mount a memory-backed/);
  match(printer(t, "medium: Memory", 'medium: ""').join("\n"), /medium: Memory/);
  for (const size of ["64Mi", "65536Ki", "67108864", "64M", "0.05Gi", "lots"])
    match(printer(t, "sizeLimit: 1Gi", `sizeLimit: ${size}`).join("\n"), /sizeLimit above/, size);
  match(printer(t, "            sizeLimit: 1Gi\n", "").join("\n"), /sizeLimit above/);
  for (const size of ["65Mi", "68M", "67108865", "1e9", "0.5Gi", "128974848k"])
    deepEqual(printer(t, "sizeLimit: 1Gi", `sizeLimit: ${size}`), [], size);
  const plain = (container) =>
    problems(t, {
      "k8s/pod.yaml": `apiVersion: v1\nkind: Pod\nmetadata:\n  name: a\nspec:\n  containers:\n    - ${container}\n`,
    }).length;
  for (const image of ["chromedp/headless-shell:1", "zenika/alpine-chrome", "localhost:5000/chromium@sha256:ab"])
    equal(plain(`{ name: a, image: "${image}" }`), 1, image);
  equal(plain("{ name: a, image: app, command: [/usr/bin/chromium] }"), 1);
  equal(plain("{ name: a, image: app:chrome, args: [--url=http://chrome:9222] }"), 0);
  equal(plain("{ name: chrome, image: app, args: [--disable-dev-shm-usage] }"), 0);
});

test("holds the workloads package.json names to their replicas and containers", (t) => {
  for (const text of ["replicas: 2", "paused: false"])
    match(printer(t, "replicas: 1", text).join("\n"), /printer\.yaml: Set replicas to 1 for printer/);
  match(printer(t, "name: chrome", "name: browser").join("\n"), /Add the chrome container to printer/);
  match(printer(t, "name: printer\nspec", "name: other\nspec").join("\n"), /No manifest defines printer/);
  const live = (...lines) =>
    shop(t, {
      "deploy/envs/live/kustomization.yaml": kustomization(
        "resources:",
        "  - ../../base",
        "  - service.yaml",
        ...lines,
      ),
    });
  const patch = "    patch: '[{ op: replace, path: /spec/replicas, value: 3 }]'";
  for (const lines of [
    ["replicas:", "  - name: printer", "    count: 3"],
    ["patches:", "  - target: { kind: Deployment, name: printer }", patch],
    ["patches:", "  - patch: '{ kind: Deployment, metadata: { name: printer }, spec: { replicas: 3 } }'"],
  ])
    match(live(...lines).join("\n"), /live\/kustomization\.yaml: Set replicas to 1/, lines.join("\n"));
  for (const wrong of [[], { printer: {} }, { printer: { replica: 1 } }, { printer: { replicas: "1" } }])
    match(shop(t, { "package.json": settings(wrong) }).join("\n"), /package\.json: jigo\.kubernetes\.workloads: /);
});

test("holds the environments package.json lists to that list and their nodePort counts", (t) => {
  const listed = (environments, files) =>
    shop(t, { "package.json": JSON.stringify({ jigo: { kubernetes: { environments } } }), ...files }).join("\n");
  const both = { "deploy/envs/dev": { nodePorts: 1 }, "deploy/envs/live/": { nodePorts: 1 } };
  const live = "deploy/envs/live/kustomization.yaml";
  equal(listed(both), "");
  equal(listed({ "deploy/envs/dev": {}, "deploy/envs/live": {} }), "");
  match(listed(both, { [live]: kustomization("resources:", "  - ../../base") }), /live, not 0;/);
  const second = `${service(30002)}    - port: 81\n      nodePort: 30003\n`;
  match(listed(both, { "deploy/envs/live/service.yaml": second }), /live, not 2;/);
  match(listed({ ...both, "deploy/envs/gone": {} }), /No kustomization defines deploy\/envs\/gone/);
  equal(
    listed({ "deploy/envs/dev": { nodePorts: 1 } }),
    `${live}: List deploy/envs/live in jigo.kubernetes.environments or remove it.`,
  );
  const component = "apiVersion: kustomize.config.k8s.io/v1alpha1\nkind: Component\n";
  equal(listed(both, { "deploy/parts/kustomization.yaml": component }), "");
  for (const wrong of [[], { "deploy/envs/dev": 1 }, { "deploy/envs/dev": { nodePort: 1 } }])
    match(listed(wrong), /package\.json: jigo\.kubernetes\.environments: (?:Map|Give)/);
});

test("jigo check reports broken manifests", (t) => {
  const root = tree(t, { ...SHOP, "deploy/envs/live/service.yaml": service(30001) });
  initRepo(root);
  const { status, stderr } = spawnSync(join(import.meta.dirname, "../bin/jigo"), ["check"], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, JIGO_INSTRUCTION_TOKENS: "none" },
  });
  equal(status, 1);
  match(stderr, /30001 is already used by deploy\/envs\/dev/);
});
