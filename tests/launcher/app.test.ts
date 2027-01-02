import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test, vi } from "vitest";

import {
  identityOf,
  isLeft,
  isRunning,
  membersOf,
  orNothing,
  startProcess,
  stopProcesses,
} from "../../tools/launcher/processes.ts";
import type { Process } from "../../tools/launcher/processes.ts";
import { serveDoor } from "../../tools/launcher/serve-door.ts";
import { tree } from "../tree.ts";

type Checked = { readonly name: string; readonly detail: string };

const APP = JSON.stringify(
  path.join(import.meta.dirname, "../..", "tools/launcher/app.ts"),
);
const RUNS_AT_ONCE = 17;
const PORTS_FOR_EACH_RUN = 600;
const API_PORT = 22_000 + (process.pid % RUNS_AT_ONCE) * PORTS_FOR_EACH_RUN;
const SIGNED_IN_PORT = API_PORT + 300;
const OPEN_PORT = API_PORT + 550;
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

test("up starts only what an app needs, and says how to use it", () => {
  expect.hasAssertions();
  const { app } = project();
  expect(Object.keys(app("up", "api").origins)).toStrictEqual(["api"]);
  app("down");
  for (const args of [
    [],
    ["start"],
    ["up", "shop"],
    ["up", "--fast"],
    ["down", "--built"],
  ]) {
    const { code, error, status } = app(...args);
    expect([code, status, error]).toStrictEqual([
      1,
      "failed",
      "Usage: bun run app <up [api|web ...] [--built] [--dev] | status | doctor | down>",
    ]);
  }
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

const runFile = (root: string) => {
  const { stdout } = spawnSync(
    "sh",
    ["-c", `ls ${path.join(root, "cache/verification/runs")}/app-*.json`],
    { encoding: "utf8" },
  );
  return JSON.parse(readFileSync(stdout.trim(), "utf8"));
};

test("a service that dies breaks the run, and only one of two ups repairs it", async () => {
  expect.hasAssertions();
  const { root, env, app, log } = project();
  const { artifactDir } = app("up");
  process.kill(-runFile(root).services.signedIn.pid, "SIGKILL");
  await sleep(200);
  const broken = app("status");
  expect([broken.code, broken.status]).toStrictEqual([1, "broken"]);
  const ups = await Promise.all(
    [1, 2].map(async () => {
      const child = spawn(process.execPath, ["app.mjs", "up"], {
        cwd: root,
        env,
        stdio: ["ignore", "pipe", "inherit"],
      });
      let text = "";
      child.stdout.on("data", (part) => (text += part));
      await once(child, "close");
      return JSON.parse(text);
    }),
  );
  const refused = ups.filter((up) => up.ok === false);
  const repaired = ups.filter((up) => up.ok === true);
  expect([refused.length, repaired.length], JSON.stringify(ups)).toStrictEqual([
    1, 1,
  ]);
  expect(refused[0].error).toMatch(/still working/u);
  expect(repaired[0].artifactDir).not.toBe(artifactDir);
  expect(log()).toStrictEqual(["prepare", "cleanup one", "prepare"]);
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

test("a service without a declared port must not open one to the network", () => {
  expect.hasAssertions();
  const { app } = project({
    api: `ready: () => new Promise((resolve) => setTimeout(resolve, 300, true)), env: { NAME: "api", PORT: ${OPEN_PORT}, HOST: "0.0.0.0" }`,
    extra: `ports: { signedIn: ${SIGNED_IN_PORT} },`,
  });
  expect(app("up", "api").error).toMatch(
    /api is open to this machine only: open to the network/u,
  );
});

test("a service gets no settings from an .env file that it did not ask for", async () => {
  expect.hasAssertions();
  const { root } = project();
  writeFileSync(path.join(root, "apps/api/.env"), "HOST=0.0.0.0\n");
  const log = path.join(root, "log-env");
  const command = [
    process.execPath,
    ...(process.versions.bun ? ["--no-env-file"] : []),
    "-e",
    "console.log('HOST is', process.env.HOST)",
  ];
  await startProcess({
    command,
    cwd: path.join(root, "apps/api"),
    env: {},
    log,
    keep: () => undefined,
  });
  while (!readFileSync(log, "utf8").includes("ended")) {
    await sleep(20);
  }
  expect(readFileSync(log, "utf8")).toMatch(/HOST is undefined/u);
});

test("an Astro build of the launcher reports nothing to Astro", async () => {
  expect.hasAssertions();
  const { root } = project();
  const log = path.join(root, "log-astro");
  await startProcess({
    command: [
      process.execPath,
      "-e",
      "console.log('Astro', process.env.ASTRO_TELEMETRY_DISABLED)",
    ],
    cwd: root,
    log,
    keep: () => undefined,
  });
  while (!readFileSync(log, "utf8").includes("ended")) {
    await sleep(20);
  }
  expect(readFileSync(log, "utf8")).toMatch(/Astro 1/u);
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

test("a command that ends on purpose must pass, and may need a moment to take effect", () => {
  expect.hasAssertions();
  for (const [code, isOk] of [
    ["setTimeout(() => {}, 20)", true],
    ["process.exit(3)", false],
  ]) {
    const { app } = project({
      api: `command: [process.execPath, "-e", ${JSON.stringify(code)}], exits: true, timeout: 4000, ready: () => Date.now() - start > 700`,
    });
    const { ok: found, error } = app("up", "api");
    expect(found, error).toBe(isOk);
  }
});

test("a service starts only after its holder is kept, and a group that lost its holder is left alone", async () => {
  expect.hasAssertions();
  const root = tree({ log: "" });
  const command = ["sh", "-c", "sleep 30 & sleep 30"];
  const settings = { command, cwd: root, log: path.join(root, "log") };
  const seen = { pid: 0, identity: "" };
  await startProcess({
    ...settings,
    keep: (holder) => Object.assign(seen, holder),
  });
  await sleep(500);
  expect(isLeft(seen)).toBe(true);
  process.kill(seen.pid, "SIGKILL");
  await sleep(300);
  await stopProcesses([seen]);
  expect(isLeft(seen), "the group still runs").toBe(true);
  process.kill(-seen.pid, "SIGKILL");

  const failed = { pid: 0, identity: "" };
  await expect(
    startProcess({
      ...settings,
      keep: (holder) => {
        Object.assign(failed, holder);
        throw new Error("not kept");
      },
    }),
  ).rejects.toThrow("not kept");
  await sleep(500);
  expect(isLeft(failed)).toBe(false);
});

function endGroup(service: Process) {
  if (isLeft(service)) {
    process.kill(-service.pid, "SIGKILL");
  }
}

test("a group that may not be stopped does not keep the others running", async () => {
  expect.hasAssertions();
  const root = tree({ log: "" });
  const services: Process[] = [];
  for (const _ of ["refused", "other"]) {
    await startProcess({
      command: ["sleep", "30"],
      cwd: root,
      log: path.join(root, "log"),
      keep: (holder) => services.push(holder),
    });
  }
  const [refused, other] = services;
  if (refused === undefined || other === undefined) {
    throw new Error("Two services must run.");
  }
  const kill = process.kill.bind(process);
  const spy = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
    if (pid === -refused.pid) {
      throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
    }
    return kill(pid, signal);
  });
  onTestFinished(() => {
    spy.mockRestore();
    for (const service of services) {
      endGroup(service);
    }
  });
  await stopProcesses(services);
  expect(isLeft(other)).toBe(false);
  expect(isLeft(refused)).toBe(true);
}, 30_000);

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

test("down stops a service that lost its holder, and up works again", () => {
  expect.hasAssertions();
  const { app } = project();
  expect(app("up").ok).toBe(true);
  const { checks } = app("doctor");
  const { detail } = checks.find(({ name }: Checked) => name === "api runs");
  const holder = Number(/\d+/u.exec(detail)?.[0]);
  const service = { pid: holder, identity: identityOf(holder) };
  onTestFinished(() => endGroup(service));
  process.kill(holder, "SIGKILL");
  expect(app("down").leftRunning).toStrictEqual([]);
  expect(isLeft(service)).toBe(false);
  const again = app("up");
  expect(again.ok, again.error).toBe(true);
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

test("the door asks for signedIn unless told otherwise", async () => {
  expect.hasAssertions();
  const { root } = project();
  writeFileSync(
    path.join(root, "other.mjs"),
    'console.log(\'{ "status": "up", "origins": {} }\');\n',
  );
  await expect(
    serveDoor({ script: path.join(root, "other.mjs"), port: 0 }),
  ).rejects.toThrow(/signedIn origin/u);
});

const sleeper = (name: string, root: string) => `import { runApp } from ${APP};
await runApp({ root: ${root}, ports: {}, services: { [${JSON.stringify(name)}]: () => ({ command: ["sleep", "60"], ready: () => true }) } });
`;

test("each checkout has its own run, also with a relative root or a new package name", () => {
  expect.hasAssertions();
  const env = { ...process.env, XDG_CACHE_HOME: tree({}) };
  const files = {
    "package.json": '{ "name": "shop" }',
    "app.mjs": sleeper("worker", '"."'),
  };
  const [one, two] = [tree(files), tree(files)];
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

test("a service cannot take a name that JavaScript uses itself", () => {
  expect.hasAssertions();
  const root = tree({
    "package.json": '{ "name": "shop" }',
    "app.mjs": sleeper("__proto__", "import.meta.dirname"),
  });
  const { stdout, status } = spawnSync(process.execPath, ["app.mjs", "up"], {
    cwd: root,
    env: { ...process.env, XDG_CACHE_HOME: path.join(root, "cache") },
    encoding: "utf8",
  });
  expect(status).toBe(1);
  expect(stdout).toMatch(/Give __proto__ another name/u);
});

test("up fails when a program does not exist, also when nothing asks the service", () => {
  expect.hasAssertions();
  const files = {
    "package.json": '{ "name": "shop" }',
    "app.mjs": sleeper("worker", '"."').replace('"sleep"', '"no-such-program"'),
  };
  const root = tree(files);
  const { stdout } = spawnSync(process.execPath, ["app.mjs", "up"], {
    cwd: root,
    env: { ...process.env, XDG_CACHE_HOME: path.join(root, "cache") },
    encoding: "utf8",
  });
  const { ok: isUp, error, leftRunning } = JSON.parse(stdout);
  expect([isUp, leftRunning]).toStrictEqual([false, []]);
  expect(error).toMatch(/^worker did not start\. Read /u);
});

test("up fails when a service names a folder that does not exist", () => {
  expect.hasAssertions();
  const app = sleeper("worker", '"."').replace(
    "command:",
    'cwd: "apps/missing", command:',
  );
  const root = tree({ "package.json": '{ "name": "shop" }', "app.mjs": app });
  const { stdout } = spawnSync(process.execPath, ["app.mjs", "up"], {
    cwd: root,
    env: { ...process.env, XDG_CACHE_HOME: path.join(root, "cache") },
    encoding: "utf8",
  });
  expect(JSON.parse(stdout).error).toMatch(
    /^worker did not start: there is no folder apps\/missing\./u,
  );
});

test("a service stays under its holder when up is killed while it starts", async () => {
  expect.hasAssertions();
  const holder = spawn(
    process.execPath,
    [
      path.join(import.meta.dirname, "../..", "tools/launcher/holder.ts"),
      tree({}),
      "sleep",
      "60",
    ],
    {
      detached: true,
      stdio: ["pipe", "ignore", "pipe", "pipe"],
    },
  );
  holder.once("error", (error) => {
    throw error;
  });
  const { pid = 0, stdin, stderr } = holder;
  const service = { pid, identity: identityOf(pid) };
  onTestFinished(async () => stopProcesses([service]));
  holder.stdio.at(3)?.destroy();
  stdin?.end("go");
  const lines = createInterface({ input: stderr ?? process.stdin });
  const [said] = await once(lines, "line");
  expect(String(said)).toMatch(/Nobody waits/u);
  await sleep(300);
  expect(isRunning(service)).toBe(true);
  await stopProcesses([service]);
  expect(isLeft(service)).toBe(false);
});

test("a program that does not report in time counts as not started", async () => {
  expect.hasAssertions();
  const cwd = tree({});
  const kept: Process[] = [];
  onTestFinished(async () => stopProcesses(kept));
  const { hasStarted } = await startProcess({
    command: ["sleep", "60"],
    cwd,
    log: path.join(cwd, "log"),
    keep: (service) => kept.push(service),
    timeout: 0,
  });
  expect(hasStarted).toBe(false);
});

const run = (settings: string) => {
  const root = tree({
    "package.json": '{ "name": "shop" }',
    "server.mjs": SERVER,
    "app.mjs": `import { runApp } from ${APP};\nawait runApp({ root: ".", ${settings} });\n`,
  });
  const env = { ...process.env, XDG_CACHE_HOME: path.join(root, "cache") };
  const app = (command: string) =>
    JSON.parse(
      spawnSync(process.execPath, ["app.mjs", command], {
        cwd: root,
        env,
        encoding: "utf8",
      }).stdout,
    );
  onTestFinished(() => void app("down"));
  return { root, app };
};

test("up refuses an app in usual that apps does not name, and a package without a name", () => {
  expect.hasAssertions();
  const { root, app } = run(
    'ports: {}, services: { worker: () => ({ command: ["sleep", "60"] }) }, apps: { all: ["worker"] }, usual: ["al"]',
  );
  const { ok: isOk, status, error } = app("up");
  expect([isOk, status, error]).toStrictEqual([
    false,
    "failed",
    "Add al to apps, or take it out of usual.",
  ]);
  writeFileSync(
    path.join(root, "app.mjs"),
    readFileSync(path.join(root, "app.mjs"), "utf8").replace(
      '["al"]',
      '["all"]',
    ),
  );
  writeFileSync(path.join(root, "package.json"), "{}");
  expect(app("up").error).toBe("Give package.json a name.");
});

test("a process number that no service can have is never left running", () => {
  expect.hasAssertions();
  for (const pid of [0, -1, Number.NaN]) {
    expect(isLeft({ pid, identity: "" }), String(pid)).toBe(false);
  }
});

test("up does not wait longer than the timeout for a slow ready", () => {
  expect.hasAssertions();
  const { app } = run(
    `ports: {}, services: { worker: () => ({ command: ["sleep", "60"], timeout: 500, ready: () => new Promise((done) => setTimeout(done, 30_000, true)) }) }`,
  );
  const start = Date.now();
  const { error, leftRunning } = app("up");
  expect(error).toMatch(/^worker did not start: no answer in time\. Read /u);
  expect(leftRunning).toStrictEqual([]);
  expect(Date.now() - start).toBeLessThan(15e3);
});

test("up fails when a service ends while the project's own checks run", () => {
  expect.hasAssertions();
  const { app } = run(
    `ports: {}, services: { worker: () => ({ command: ["sleep", "1"], ready: () => true }) }, checks: () => new Promise((done) => setTimeout(done, 1500, []))`,
  );
  expect(app("up").error).toMatch(/worker runs/u);
});

test("the door does not lead to a run that is broken", async () => {
  expect.hasAssertions();
  const { root } = project();
  writeFileSync(
    path.join(root, "other.mjs"),
    'console.log(\'{ "ok": false, "status": "broken", "origins": { "signedIn": "http://localhost:1" } }\');\n',
  );
  await expect(
    serveDoor({ script: path.join(root, "other.mjs"), port: 0 }),
  ).rejects.toThrow(/something is wrong/u);
});

test("a holder finds the children of a service that has its own PATH", () => {
  expect.hasAssertions();
  const { app } = run(
    `ports: {}, services: { worker: () => ({ command: ["/bin/sh", "-c", "/bin/sleep 60 & exit 1"], env: { PATH: "/nowhere" }, timeout: 3000, ready: () => false }) }`,
  );
  expect(app("up").leftRunning).toStrictEqual([]);
});

const failed = (said: object) =>
  Object.assign(new Error("lsof failed"), {
    code: 1,
    stdout: "",
    stderr: "",
    ...said,
  });

test("a computer where nothing listens is not a failure of lsof", () => {
  expect.hasAssertions();
  expect(orNothing(failed({}))).toStrictEqual({ stdout: "" });
  for (const said of [{ stderr: "lsof: no such option" }, { code: "ENOENT" }]) {
    expect(() => orNothing(failed(said))).toThrow(/lsof failed/u);
  }
});

test("up fails when ready never answers", () => {
  expect.hasAssertions();
  const { app } = run(
    `ports: {}, services: { worker: () => ({ command: ["sleep", "60"], timeout: 500, ready: () => new Promise(() => {}) }) }`,
  );
  const { error, leftRunning } = app("up");
  expect(error).toMatch(/no answer in time/u);
  expect(leftRunning).toStrictEqual([]);
});
