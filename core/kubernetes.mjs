import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";

import { parseAllDocuments } from "yaml";

import { listFiles } from "./files.mjs";
import { manifest } from "./ratchet-checks.mjs";
import { run } from "./ratchet.mjs";

const YAML_FILE = /\.ya?ml$/;
const KUSTOMIZATION = /^(?:kustomization\.ya?ml|Kustomization)$/;
const MANIFEST = /^\s*(?:- )?["']?apiVersion["']?:/m;
const REMOTE = /:\/\/|\?ref=|^(?:git@|github\.com\/)/;
const CHROME_NAMES = new Set(["chrome", "chromium", "google-chrome", "google-chrome-stable", "headless-shell"]);
const CHROME_IMAGE = /(?:^|[^a-z0-9])(?:chrome|chromium|headless-shell|browserless)(?:$|[^a-z0-9])/;
const SHM = "/dev/shm";
const SHM_DEFAULT = 64 * 2 ** 20;
const QUANTITY = /^(\d+(?:\.\d+)?)(?:([KMGTPE]i|[kMGTPE])|[eE](\d+))?$/;
const UNITS = ["k", "M", "G", "T", "P", "E"];
const SETTING = "package.json: jigo.kubernetes.workloads";
const ENVIRONMENTS = "package.json: jigo.kubernetes.environments";

const list = (value) => (Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined) : []);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const nameOf = (file) => file.slice(file.lastIndexOf("/") + 1);

function parse(text) {
  const docs = [...parseAllDocuments(text, { merge: true, logLevel: "silent" })];
  const error = docs.flatMap(({ errors }) => errors)[0];
  if (error) return { docs: [], error: error.message.split("\n")[0] };
  const values = docs.map((doc) => doc.toJS()).filter((value) => value !== null);
  return { docs: values.flatMap((value) => (value?.kind === "List" ? list(value.items) : [value])) };
}

function bytes(quantity) {
  const match = QUANTITY.exec(String(quantity ?? ""));
  if (!match) return 0;
  const [, amount, unit = "", exponent = "0"] = match;
  const power = unit ? UNITS.findIndex((name) => name.toLowerCase() === unit[0].toLowerCase()) + 1 : 0;
  return Number(amount) * (unit.endsWith("i") ? 1024 : 1000) ** power * 10 ** Number(exponent);
}

function podOf({ kind, spec }) {
  if (kind === "Pod") return spec;
  return (spec?.jobTemplate?.spec ?? spec)?.template?.spec;
}

const containersOf = (pod) => [...list(pod?.initContainers), ...list(pod?.containers)];

function runsChrome({ name, image, command }) {
  const repository = String(image ?? "")
    .replace(/@.*$/, "")
    .replace(/:[^/]*$/, "");
  const [binary] = list(command);
  return CHROME_NAMES.has(name) || CHROME_IMAGE.test(repository) || CHROME_NAMES.has(nameOf(String(binary ?? "")));
}

function shmProblem(container, pod) {
  if ([...list(container.command), ...list(container.args)].includes("--disable-dev-shm-usage")) return null;
  const mount = list(container.volumeMounts).find(({ mountPath }) => mountPath?.replace(/\/$/, "") === SHM);
  if (!mount) return `mount a memory-backed emptyDir at ${SHM}`;
  const volume = list(pod.volumes).find(({ name }) => name === mount.name);
  if (volume?.emptyDir?.medium !== "Memory")
    return `back the ${mount.name} volume at ${SHM} with an emptyDir that sets medium: Memory`;
  if (bytes(volume.emptyDir.sizeLimit) <= SHM_DEFAULT)
    return `give the ${mount.name} volume at ${SHM} a sizeLimit above the 64Mi default`;
  return null;
}

function chromeProblems({ file, value }) {
  const pod = podOf(value);
  return containersOf(pod)
    .filter(runsChrome)
    .flatMap((container) => {
      const problem = shmProblem(container, pod);
      return problem
        ? [`${file}: Chrome crashes when shared memory runs out; in container ${container.name}, ${problem}.`]
        : [];
    });
}

function readPatches(root, dir, kustomization) {
  const entries = [
    ...list(kustomization.patches),
    ...list(kustomization.patchesJson6902),
    ...list(kustomization.patchesStrategicMerge).map((item) =>
      String(item).includes("\n") ? { patch: item } : { path: item },
    ),
  ];
  return entries.flatMap(({ path, patch, target }) => {
    const file = path ? posix.join(dir, path) : null;
    if (file && !existsSync(join(root, file))) return [];
    const { docs } = parse(file ? readFileSync(join(root, file), "utf8") : String(patch ?? ""));
    return docs.map((body) => ({ file, target, body }));
  });
}

function readTree(root) {
  const files = new Map();
  const kustomizations = new Map();
  const problems = [];
  const broken = new Map();
  for (const file of listFiles(root)) {
    const kustomize = KUSTOMIZATION.test(nameOf(file));
    if (file.startsWith("vendor/") || (!kustomize && !YAML_FILE.test(file))) continue;
    const text = readFileSync(join(root, file), "utf8");
    if (!kustomize && !MANIFEST.test(text)) continue;
    const { docs, error } = parse(text);
    if (error) {
      if (kustomize) problems.push(`${file}: Fix the invalid YAML: ${error}`);
      else broken.set(file, error);
    } else if (kustomize) {
      const dir = posix.dirname(file);
      const value = isObject(docs[0]) ? docs[0] : {};
      kustomizations.set(dir, { file, value, patches: readPatches(root, dir, value) });
    } else files.set(file, docs.filter(isObject));
  }
  return { files, kustomizations, broken, problems };
}

function references(dir, { value }) {
  return [...list(value.resources), ...list(value.bases), ...list(value.components)]
    .map(String)
    .filter((item) => !REMOTE.test(item))
    .map((item) => posix.join(dir, item).replace(/\/$/, ""));
}

function referenceProblems(root, { kustomizations, broken }) {
  return [...kustomizations].flatMap(([dir, kustomization]) =>
    references(dir, kustomization).flatMap((path) => {
      if (broken.has(path)) return [`${path}: Fix the invalid YAML: ${broken.get(path)}`];
      if (existsSync(join(root, path)) || run("git", ["check-ignore", "-q", path], root) !== null) return [];
      return [`${kustomization.file}: Add ${path} or stop listing it; the file does not exist.`];
    }),
  );
}

function portsOf(file, service) {
  if (service?.kind !== "Service") return [];
  return list(service.spec?.ports)
    .filter(({ nodePort }) => nodePort)
    .map(({ nodePort, protocol = "TCP" }) => ({
      file,
      service: service.metadata?.name,
      key: `${nodePort}/${protocol}`,
    }));
}

function patchedPorts({ file, patches }) {
  return patches.flatMap((patch) => {
    if (!Array.isArray(patch.body)) return portsOf(patch.file ?? file, patch.body);
    return patch.body
      .filter(({ path, value }) => /^\/spec\/ports\/\d+\/nodePort$/.test(path) && value)
      .map(({ value }) => ({ file: patch.file ?? file, service: patch.target?.name, key: `${value}/TCP` }));
  });
}

function environmentPorts(tree, dir, seen = new Set()) {
  if (seen.has(dir)) return [];
  seen.add(dir);
  const kustomization = tree.kustomizations.get(dir);
  const inherited = references(dir, kustomization).flatMap((path) =>
    tree.kustomizations.has(path)
      ? environmentPorts(tree, path, seen)
      : (tree.files.get(path) ?? []).flatMap((value) => portsOf(path, value)),
  );
  const patched = patchedPorts(kustomization);
  const replaced = new Set(patched.map(({ service }) => service));
  return [...inherited.filter(({ service }) => !replaced.has(service) && !replaced.has(undefined)), ...patched];
}

const referencedPaths = (tree) =>
  new Set([...tree.kustomizations].flatMap(([dir, kustomization]) => references(dir, kustomization)));

function environmentsOf(tree) {
  const referenced = referencedPaths(tree);
  return [...tree.kustomizations]
    .filter(([dir, { value }]) => !referenced.has(dir) && value.kind !== "Component")
    .map(([dir]) => dir);
}

function environmentProblems(root, tree) {
  const environments = manifest(root).jigo?.kubernetes?.environments;
  if (environments === undefined) return [];
  if (!isObject(environments)) return [`${ENVIRONMENTS}: Map each environment's folder to its nodePorts.`];
  const listed = new Set(Object.keys(environments).map((dir) => posix.join(dir).replace(/\/$/, "")));
  const unlisted = environmentsOf(tree)
    .filter((dir) => !listed.has(dir))
    .map((dir) => `${tree.kustomizations.get(dir).file}: List ${dir} in jigo.kubernetes.environments or remove it.`);
  const found = Object.entries(environments).flatMap(([name, needs]) => {
    const valid =
      isObject(needs) &&
      Object.keys(needs).every((key) => key === "nodePorts") &&
      (needs.nodePorts === undefined || (Number.isInteger(needs.nodePorts) && needs.nodePorts >= 0));
    if (!valid) return [`${ENVIRONMENTS}: Give ${name} a whole number of nodePorts, or {} for any.`];
    const dir = posix.join(name).replace(/\/$/, "");
    const kustomization = tree.kustomizations.get(dir);
    if (!kustomization) return [`${ENVIRONMENTS}: No kustomization defines ${name}; restore it or drop the entry.`];
    const count = environmentPorts(tree, dir).length;
    if (needs.nodePorts === undefined || count === needs.nodePorts) return [];
    return [
      `${kustomization.file}: Set ${needs.nodePorts} nodePorts in ${dir}, not ${count}; package.json requires it.`,
    ];
  });
  return [...unlisted, ...found];
}

function nodePortProblems(tree, resources) {
  const referenced = referencedPaths(tree);
  const claims = environmentsOf(tree).flatMap((dir) =>
    environmentPorts(tree, dir).map((port) => ({ ...port, owner: dir })),
  );
  for (const { file, value } of resources)
    if (!referenced.has(file)) claims.push(...portsOf(file, value).map((port) => ({ ...port, owner: file })));
  const owners = new Map();
  const found = claims.flatMap(({ file, key, owner }) => {
    const first = owners.get(key);
    if (first === undefined) {
      owners.set(key, owner);
      return [];
    }
    return [`${file}: Give ${owner} a free nodePort; ${key.split("/")[0]} is already used by ${first}.`];
  });
  for (const { file, value } of resources)
    if (value.kind === "Service" && value.spec?.type === "NodePort")
      for (const { port, nodePort } of list(value.spec.ports))
        if (!nodePort) found.push(`${file}: Set nodePort for port ${port}; without it the cluster picks a random one.`);
  return found;
}

function replicaChanges(tree, name) {
  return [...tree.kustomizations.values()].flatMap(({ file, value, patches }) => [
    ...list(value.replicas)
      .filter((item) => item.name === name)
      .map(({ count }) => ({ file, replicas: count })),
    ...patches.flatMap(({ file: path, target, body }) => {
      if (Array.isArray(body))
        return body
          .filter((step) => target?.name === name && step.path === "/spec/replicas")
          .map((step) => ({ file: path ?? file, replicas: step.value }));
      if ((target?.name ?? body?.metadata?.name) !== name || body?.spec?.replicas === undefined) return [];
      return [{ file: path ?? file, replicas: body.spec.replicas }];
    }),
  ]);
}

function workloadProblems(root, tree, resources) {
  const workloads = manifest(root).jigo?.kubernetes?.workloads;
  if (workloads === undefined) return [];
  if (!isObject(workloads)) return [`${SETTING}: Map each workload name to its replicas and containers.`];
  return Object.entries(workloads).flatMap(([name, needs]) => {
    const unknown = Object.keys(needs ?? {}).filter((key) => key !== "replicas" && key !== "containers");
    const valid =
      isObject(needs) &&
      unknown.length === 0 &&
      (needs.replicas === undefined || Number.isInteger(needs.replicas)) &&
      (needs.containers === undefined || Array.isArray(needs.containers)) &&
      (needs.replicas !== undefined || needs.containers?.length > 0);
    if (!valid) return [`${SETTING}: Give ${name} a whole number of replicas, a list of containers, or both.`];
    const defined = resources.filter(({ value }) => podOf(value) && value.metadata?.name === name);
    if (defined.length === 0) return [`${SETTING}: No manifest defines ${name}; restore it or drop the entry.`];
    const counts = defined.map(({ file, value }) => ({ file, replicas: value.spec.replicas }));
    const wrong = [...counts, ...replicaChanges(tree, name)].filter(
      ({ replicas }) => needs.replicas !== undefined && replicas !== needs.replicas,
    );
    const missing = defined.flatMap(({ file, value }) => {
      const names = containersOf(podOf(value)).map((container) => container.name);
      return list(needs.containers)
        .filter((container) => !names.includes(container))
        .map((container) => `${file}: Add the ${container} container to ${name}; package.json requires it.`);
    });
    return [
      ...wrong.map(({ file }) => `${file}: Set replicas to ${needs.replicas} for ${name}; package.json requires it.`),
      ...missing,
    ];
  });
}

export function kubernetesProblems(root) {
  const tree = readTree(root);
  const patches = new Set([...tree.kustomizations.values()].flatMap((item) => item.patches.map(({ file }) => file)));
  const resources = [...tree.files]
    .filter(([file]) => !patches.has(file))
    .flatMap(([file, values]) => values.map((value) => ({ file, value })));
  return [
    ...tree.problems,
    ...referenceProblems(root, tree),
    ...nodePortProblems(tree, resources),
    ...environmentProblems(root, tree),
    ...resources.flatMap(chromeProblems),
    ...workloadProblems(root, tree, resources),
  ];
}
