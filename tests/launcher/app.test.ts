import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vitest";

import {
  identityOf,
  isLeft,
  isRunning,
  membersOf,
  startProcess,
  stopProcesses,
} from "../../tools/launcher/processes.ts";
import type { Process } from "../../tools/launcher/processes.ts";
import { tree } from "../tree.ts";

type Checked = { readonly name: string; readonly detail: string };

const APP = JSON.stringify(
  path.join(import.meta.dirname, "../..", "tools/launcher/app.ts"),
);
const RUNS_AT_ONCE = 17;
const PORTS_FOR_EACH_RUN = 600;
const API_PORT = 22_000 + (process.pid % RUNS_AT_ONCE) * PORTS_FOR_EACH_RUN;
const SIGNED_IN_PORT = API_PORT + 300;
const SERVER = `import { createServer } from "node:http";
import { spawn } from "node:child_process";
if (process.env.CHILD) spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
if (process.env.STUBBORN) process.on("SIGTERM", () => {});
if (process.env.FAIL) process.exit(1);
createServer((request, response) => {
  response.end(JSON.stringify({ name: process.env.NAME, agent: process.env.CLAUDE_TEST ?? null }));
}).listen(Number(process.env.PORT), process.env.HOST ?? "127.0.0.1");
`;

function project({ host = "127.0.0.1", fail = "", extra = "", api = "" } = {}) {
  const root = tree({
    "package.json": '{ "name": "shop" }',
    "apps/api/server.mjs": SERVER,
    "app.mjs": `import { appendFileSync } from "node:fs";
import { runApp } from ${APP};
const start = Date.now();
const log = (line) => appendFileSync(\`\${import.meta.dirname}/log\`, line + "\\n");
const service = (name, port, env = {}) => ({ command: [process.execPath, "server.mjs"], cwd: "apps/api", shows: name, env: { NAME: name, PORT: port, ...env } });
await runApp({
  root: import.meta.dirname,
  ports: { api: ${API_PORT}, signedIn: ${SIGNED_IN_PORT} },
  options: { built: { type: "boolean" } },
  apps: { api: ["api"], web: ["api", "signedIn"] },
  services: {
    api: ({ ports }) => ({ ...service("api", ports.api, { CHILD: "1", STUBBORN: "" }), ${api} }),
    signedIn: ({ ports }) => service("signedIn", ports.signedIn, { HOST: ${JSON.stringify(host)}, FAIL: ${JSON.stringify(fail)} }),
  },
  prepare: (run, keep) => { log("prepare"); keep({ database: "one" }); },
  cleanup: async ({ data }) => { log("cleanup " + data.database); await new Promise((resolve) => setTimeout(resolve, 300)); return []; },
  describe: ({ data }) => ({ database: data.database }),
  ${extra}
});
`,
  });
  const env = {
    ...process.env,
    XDG_CACHE_HOME: path.join(root, "cache"),
    CLAUDE_TEST: "agent",
  };
  const app = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["app.mjs", ...args],
      { cwd: root, env, encoding: "utf8" },
    );
    expect(stderr).toBe("");
    return { code: status, ...JSON.parse(stdout) };
  };
  onTestFinished(() => void app("down"));
  return {
    root,
    env,
    app,
    log: () => readFileSync(path.join(root, "log"), "utf8").trim().split("\n"),
  };
}

test("up starts and checks every service, a second up keeps the run, and down leaves nothing", async () => {
  expect.hasAssertions();
  const { app, log } = project();
  expect(app("status")).toStrictEqual({
    code: 0,
    ok: false,
    status: "down",
    origins: {},
    artifactDir: null,
  });
  expect(app("doctor").code).toBe(1);

  const run = app("up");
  expect(run.code, JSON.stringify(run)).toBe(0);
  expect(run.ok).toBe(true);
  expect(run.status).toBe("up");
  expect(Object.keys(run.origins)).toStrictEqual(["api", "signedIn"]);
  expect(run.database).toBe("one");
  expect(run.checks.map(({ name }: Checked) => name).slice(0, 3)).toStrictEqual(
    ["api runs", "api answers", "api is open to this machine only"],
  );
  await expect(
    fetch(run.origins.signedIn).then(async (response) => response.json()),
  ).resolves.toStrictEqual({
    name: "signedIn",
    agent: null,
  });

  const { notes, ...same } = run;
  const page: unknown = expect.stringContaining(
    ` open ${run.origins.signedIn}\`. `,
  );
  expect(notes).toStrictEqual([page, "Run down when you finish."]);
  expect(app("up")).toStrictEqual({
    ...same,
    notes: ["It was already up.", page],
  });
  expect(app("doctor")).toStrictEqual({ ...same, notes: [page] });
  expect(app("up", "api").error).toMatch(/other apps or options/u);
  expect(app("up", "--built").error).toMatch(/other apps or options/u);
  expect(app("status").ok).toBe(true);

  expect(app("down")).toStrictEqual({
    code: 0,
    ok: true,
    status: "down",
    origins: {},
    artifactDir: run.artifactDir,
    leftRunning: [],
  });
  expect(existsSync(path.join(run.artifactDir, "api.log"))).toBe(true);
  await expect(fetch(run.origins.api)).rejects.toThrow("connect");
  expect(app("down").ok).toBe(true);
  expect(log()).toStrictEqual(["prepare", "cleanup one"]);
});

test("a service that ends, or that the network can reach, fails up and everything stops", () => {
  expect.hasAssertions();
  for (const [settings, reason] of [
    [{ fail: "1" }, /signedIn did not start/u],
    [
      { host: "0.0.0.0" },
      /signedIn is open to this machine only: open to the network/u,
    ],
  ] as const) {
    const { app, log } = project(settings);
    const run = app("up");
    expect([run.code, run.ok, run.status, run.leftRunning]).toStrictEqual([
      1,
      false,
      "failed",
      [],
    ]);
    expect(run.error).toMatch(reason);
    expect(app("status").status).toBe("down");
    expect(log()).toStrictEqual(["prepare", "cleanup one"]);
  }
});

test("only this account can read a run, and a failed command keeps its words in the log", () => {
  expect.hasAssertions();
  const api = `ready: async () => (await import("node:child_process")).execFileSync(process.execPath, ["-e", "console.error('hidden-word'); process.exit(1)"], { stdio: "pipe" }), timeout: 1000`;
  const { app } = project({ api });
  const { error, artifactDir } = app("up", "api");
  expect(error).toMatch(/api did not start: \S+ failed \(1\)\. Read /u);
  expect(error).not.toMatch(/hidden-word/u);
  expect(readFileSync(path.join(artifactDir, "launcher.log"), "utf8")).toMatch(
    /hidden-word/u,
  );
  expect(statSync(artifactDir).mode.toString(8)).toMatch(/00$/u);
  for (const name of ["api.log", "launcher.log"]) {
    expect(statSync(path.join(artifactDir, name)).mode.toString(8)).toMatch(
      /00$/u,
    );
  }
});

test("another program on the same port cannot answer for a service", async () => {
  expect.hasAssertions();
  const { app } = project();
  const { origins } = app("up");
  const code = `require("node:http").createServer((_, response) => response.end("api signedIn")).listen(${new URL(origins.api).port}, "::1", () => console.log("up"))`;
  const other = spawn(process.execPath, ["-e", code], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  onTestFinished(() => void other.kill());
  await once(other.stdout, "data");
  const { ok: isOk, checks } = app("doctor");
  expect(isOk).toBe(false);
  expect(
    checks.find(
      ({ name }: Checked) => name === "api is open to this machine only",
    ).detail,
  ).toMatch(/another program/u);
});

test("a service gets no settings from the shell that it did not ask for", async () => {
  expect.hasAssertions();
  const { root } = project();
  process.env.SHOP_DATABASE_URL = "mongodb://shop.example/live";
  onTestFinished(() => void delete process.env.SHOP_DATABASE_URL);
  const command = [
    process.execPath,
    "-e",
    "console.log('settings', typeof process.env.PATH, process.env.SHOP_DATABASE_URL ?? 'nothing')",
  ];
  const unset: Record<string, string> = {};
  Reflect.set(unset, "SHOP_DATABASE_URL", undefined);
  for (const [name, env, inherit, seen] of [
    ["not-named", {}, [], "nothing"],
    ["unset", unset, [], "nothing"],
    ["named", {}, ["SHOP_DATABASE_URL"], "mongodb://shop.example/live"],
  ] as const) {
    const log = path.join(root, `log-shell-${name}`);
    await startProcess({
      command,
      cwd: root,
      env,
      inherit,
      log,
      keep: () => undefined,
    });
    while (!readFileSync(log, "utf8").includes("ended")) {
      await sleep(20);
    }
    expect(readFileSync(log, "utf8")).toContain(`settings string ${seen}`);
  }
  await expect(
    startProcess({
      command,
      cwd: root,
      ...JSON.parse('{ "inherit": "PATH" }'),
      log: path.join(root, "log"),
      keep: () => undefined,
    }),
  ).rejects.toThrow(/list of names/u);
});

function endGroup(service: Process) {
  if (isLeft(service)) {
    process.kill(-service.pid, "SIGKILL");
  }
}

test("the down of a test run stops only the run that it started", () => {
  expect.hasAssertions();
  const { app, env } = project();
  const as = (testRun: string | undefined, command: string) => {
    Object.assign(env, { JIGO_TEST_RUN: testRun });
    return app(command);
  };
  const isUp = () => as(undefined, "status").status === "up";
  const refuses = () =>
    expect(as("first", "up").error).toMatch(/not for this test run/u);
  as("first", "up");
  as(undefined, "down");
  as(undefined, "up");
  refuses();
  expect(as("first", "down").ok).toBe(true);
  expect(isUp()).toBe(true);
  const { checks } = as(undefined, "status");
  const { detail } = checks.find(({ name }: Checked) => name === "api runs");
  process.kill(-Number(/\d+/u.exec(detail)?.[0]), "SIGKILL");
  refuses();
  expect(
    as(undefined, "status").checks.find(
      ({ name }: Checked) => name === "signedIn runs",
    ).ok,
  ).toBe(true);
  as(undefined, "down");
  as("second", "up");
  as("first", "down");
  expect(isUp()).toBe(true);
  as("second", "down");
  expect(isUp()).toBe(false);
});

test("a group that lost its first process is stopped only when a noted process is still in it", async () => {
  expect.hasAssertions();
  const root = tree({ log: "" });
  const held = { pid: 0, identity: "" };
  await startProcess({
    command: ["sh", "-c", "trap '' TERM; sleep 30 & sleep 30"],
    cwd: root,
    log: path.join(root, "log"),
    keep: (holder) => Object.assign(held, holder),
  });
  onTestFinished(() => endGroup(held));
  await sleep(500);
  const members = membersOf(held);
  expect(members.length).toBeGreaterThan(2);
  const outside = { pid: process.pid, identity: identityOf(process.pid) };
  const foreign = [
    { pid: held.pid, identity: "another start", members: [] },
    {
      ...held,
      identity: "another start",
      members: members.map(({ pid }) => ({ pid, identity: "another start" })),
    },
    { ...held, identity: "another start", members: [outside] },
  ];
  await stopProcesses(foreign);
  expect(isRunning(held), "its first process still runs").toBe(true);

  process.kill(held.pid, "SIGKILL");
  await sleep(300);
  await stopProcesses(foreign);
  const others = members.filter(({ pid }) => pid !== held.pid);
  expect(others.every((member) => isRunning(member))).toBe(true);

  await stopProcesses([{ ...held, members }]);
  expect(isLeft(held), "a process that ignores SIGTERM is stopped too").toBe(
    false,
  );
}, 30_000);

test("a run whose up was killed is broken, and down stops what it started", async () => {
  expect.hasAssertions();
  const { root, env, app } = project({
    extra:
      "checks: async () => { log('checking'); await new Promise((resolve) => setTimeout(resolve, 60_000)); return []; },",
  });
  const up = spawn(process.execPath, ["app.mjs", "up"], {
    cwd: root,
    env,
    stdio: "ignore",
  });
  while (
    !existsSync(path.join(root, "log")) ||
    !readFileSync(path.join(root, "log"), "utf8").includes("checking")
  ) {
    await sleep(20);
  }
  expect(app("status").status).toBe("starting");
  expect(app("down").error).toMatch(/still working/u);
  up.kill("SIGKILL");
  await once(up, "close");
  expect(app("status").status).toBe("broken");
  expect(app("down").leftRunning).toStrictEqual([]);
});

const sleeper = (name: string, root: string) => `import { runApp } from ${APP};
await runApp({ root: ${root}, ports: {}, services: { [${JSON.stringify(name)}]: () => ({ command: ["sleep", "60"], ready: () => true }) } });
`;

test("each checkout has its own run, also with a relative root or a new package name", () => {
  expect.hasAssertions();
  const env = { ...process.env, XDG_CACHE_HOME: tree({}) };
  const files = {
    "shop/package.json": '{ "name": "shop" }',
    "shop/app.mjs": sleeper("worker", '"."'),
  };
  const [one, two] = [
    path.join(tree(files), "shop"),
    path.join(tree(files), "shop"),
  ];
  const app = (cwd: string, command: string) =>
    JSON.parse(
      spawnSync(process.execPath, ["app.mjs", command], {
        cwd,
        env,
        encoding: "utf8",
      }).stdout,
    );
  onTestFinished(() => void app(one, "down"));
  expect(app(one, "up").status).toBe("up");
  expect(app(two, "status").status).toBe("down");
  app(two, "down");
  expect(app(one, "status").status).toBe("up");
  writeFileSync(path.join(one, "package.json"), '{ "name": "store" }');
  expect(app(one, "status").status).toBe("up");
  const { status, artifactDir } = app(one, "down");
  expect([status, artifactDir?.includes("/shop/")]).toStrictEqual([
    "down",
    true,
  ]);
});

const OPEN_PORT = API_PORT + 550;

test("a service without a declared port must not open one to the network", () => {
  expect.hasAssertions();
  const { app } = project({
    api: `ready: async () => fetch("http://127.0.0.1:${OPEN_PORT}").then(() => true, () => false), env: { NAME: "api", PORT: ${OPEN_PORT}, HOST: "0.0.0.0" }`,
    extra: `ports: { signedIn: ${SIGNED_IN_PORT} },`,
  });
  expect(app("up", "api").error).toMatch(
    /api is open to this machine only: open to the network/u,
  );
});
