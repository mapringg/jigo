import { deepEqual, equal, match, ok, rejects } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { identityOf, isLeft, isRunning, startProcess, stopProcesses } from "../testing/app-processes.ts";
import { serveDoor } from "../testing/launcher.ts";
import { tree } from "./tree.mjs";

const APP = JSON.stringify(join(import.meta.dirname, "..", "testing", "app.ts"));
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

function project(t, { host = "127.0.0.1", fail = "", extra = "", api = "" } = {}) {
  const ended = {};
  t.after(() => ended.down?.());
  const root = tree(t, {
    "package.json": '{ "name": "shop" }',
    "apps/api/server.mjs": SERVER,
    "app.mjs": `import { appendFileSync } from "node:fs";
import { runApp } from ${APP};
const start = Date.now();
const log = (line) => appendFileSync(${"`${import.meta.dirname}/log`"}, line + "\\n");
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
  const env = { ...process.env, XDG_CACHE_HOME: join(root, "cache"), CLAUDE_TEST: "agent" };
  const app = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["app.mjs", ...args], { cwd: root, env, encoding: "utf8" });
    equal(stderr, "");
    return { code: status, ...JSON.parse(stdout) };
  };
  ended.down = () => app("down");
  return { root, env, app, log: () => readFileSync(join(root, "log"), "utf8").trim().split("\n") };
}

test("up starts and checks every service, a second up keeps the run, and down leaves nothing", async (t) => {
  const { app, log } = project(t);
  deepEqual(app("status"), { code: 0, ok: false, status: "down", origins: {}, artifactDir: null });
  equal(app("doctor").code, 1);

  const run = app("up");
  equal(run.code, 0, JSON.stringify(run));
  equal(run.ok, true);
  equal(run.status, "up");
  deepEqual(Object.keys(run.origins), ["api", "signedIn"]);
  equal(run.database, "one");
  deepEqual(run.checks.map(({ name }) => name).slice(0, 3), ["api runs", "api answers", "api is open to this machine only"]);
  deepEqual(await (await fetch(run.origins.signedIn)).json(), { name: "signedIn", agent: null });

  const { notes, ...again } = app("up");
  deepEqual(again, run);
  deepEqual(notes, ["It was already up."]);
  deepEqual(app("doctor"), run);
  match(app("up", "api").error, /other apps or options/u);
  match(app("up", "--built").error, /other apps or options/u);
  equal(app("status").ok, true);

  deepEqual(app("down"), { code: 0, ok: true, status: "down", origins: {}, artifactDir: run.artifactDir, leftRunning: [] });
  ok(existsSync(join(run.artifactDir, "api.log")));
  await fetch(run.origins.api).then(() => ok(false, "still up"), () => {});
  equal(app("down").ok, true);
  deepEqual(log(), ["prepare", "cleanup one"]);
});

test("up starts only what an app needs, and says how to use it", (t) => {
  const { app } = project(t);
  deepEqual(Object.keys(app("up", "api").origins), ["api"]);
  app("down");
  for (const args of [[], ["start"], ["up", "shop"], ["up", "--fast"], ["down", "--built"]]) {
    const { code, error, status } = app(...args);
    deepEqual([code, status, error], [1, "failed", "Usage: bun run app <up [api|web ...] [--built] [--dev] | status | doctor | down>"]);
  }
});

test("a service that ends, or that the network can reach, fails up and everything stops", (t) => {
  for (const [settings, reason] of [
    [{ fail: "1" }, /signedIn did not start/u],
    [{ host: "0.0.0.0" }, /signedIn is open to this machine only: open to the network/u],
  ]) {
    const { app, log } = project(t, settings);
    const run = app("up");
    deepEqual([run.code, run.ok, run.status, run.leftRunning], [1, false, "failed", []]);
    match(run.error, reason);
    equal(app("status").status, "down");
    deepEqual(log(), ["prepare", "cleanup one"]);
  }
});

const runFile = (root) => {
  const { stdout } = spawnSync("sh", ["-c", `ls ${join(root, "cache/verification/runs")}/app-*.json`], { encoding: "utf8" });
  return JSON.parse(readFileSync(stdout.trim(), "utf8"));
};

test("a service that dies breaks the run, and only one of two ups repairs it", async (t) => {
  const { root, env, app, log } = project(t);
  const { artifactDir } = app("up");
  process.kill(-runFile(root).services.signedIn.pid, "SIGKILL");
  await sleep(200);
  const broken = app("status");
  deepEqual([broken.code, broken.status], [1, "broken"]);
  const ups = await Promise.all(
    [1, 2].map(async () => {
      const child = spawn(process.execPath, ["app.mjs", "up"], { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] });
      let text = "";
      child.stdout.on("data", (part) => (text += part));
      await new Promise((resolve) => child.once("close", resolve));
      return JSON.parse(text);
    }),
  );
  deepEqual(ups.map((up) => up.ok).toSorted(), [false, true], JSON.stringify(ups));
  match(ups.find((up) => !up.ok).error, /still working/u);
  ok(ups.find((up) => up.ok).artifactDir !== artifactDir);
  deepEqual(log(), ["prepare", "cleanup one", "prepare"]);
});

test("only this account can read a run, and a failed command keeps its words in the log", (t) => {
  const api = `ready: async () => (await import("node:child_process")).execFileSync(process.execPath, ["-e", "console.error('hidden-word'); process.exit(1)"], { stdio: "pipe" }), timeout: 1000`;
  const { app } = project(t, { api });
  const { error, artifactDir } = app("up", "api");
  match(error, /api did not start: \S+ failed \(1\)\. Read /u);
  ok(!error.includes("hidden-word"));
  match(readFileSync(join(artifactDir, "launcher.log"), "utf8"), /hidden-word/u);
  equal(statSync(artifactDir).mode & 0o077, 0);
  for (const name of ["api.log", "launcher.log"]) equal(statSync(join(artifactDir, name)).mode & 0o077, 0);
});

test("another program on the same port cannot answer for a service", async (t) => {
  const { app } = project(t);
  const { origins } = app("up");
  const code = `require("node:http").createServer((_, response) => response.end("api signedIn")).listen(${new URL(origins.api).port}, "::1", () => console.log("up"))`;
  const other = spawn(process.execPath, ["-e", code], { stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => other.kill());
  await new Promise((resolve) => other.stdout.once("data", resolve));
  const { ok: isOk, checks } = app("doctor");
  equal(isOk, false);
  match(checks.find(({ name }) => name === "api is open to this machine only").detail, /another program/u);
});

test("a service without a declared port must not open one to the network", (t) => {
  const { app } = project(t, { api: `ready: () => new Promise((resolve) => setTimeout(resolve, 300, true)), env: { NAME: "api", PORT: ${OPEN_PORT}, HOST: "0.0.0.0" }`, extra: `ports: { signedIn: ${SIGNED_IN_PORT} },` });
  match(app("up", "api").error, /api is open to this machine only: open to the network/u);
});

test("a service gets no settings from an .env file that it did not ask for", async (t) => {
  const { root } = project(t);
  writeFileSync(join(root, "apps/api/.env"), "HOST=0.0.0.0\n");
  const log = join(root, "log-env");
  const command = [process.execPath, ...(process.versions.bun ? ["--no-env-file"] : []), "-e", "console.log('HOST is', process.env.HOST)"];
  await startProcess({ command, cwd: join(root, "apps/api"), env: {}, log, keep: () => {} });
  while (!readFileSync(log, "utf8").includes("ended")) await sleep(20);
  match(readFileSync(log, "utf8"), /HOST is undefined/u);
});

test("a service gets no settings from the shell that it did not ask for", async (t) => {
  const { root } = project(t);
  process.env.SHOP_DATABASE_URL = "mongodb://shop.example/live";
  t.after(() => delete process.env.SHOP_DATABASE_URL);
  const command = [process.execPath, "-e", "console.log('settings', typeof process.env.PATH, process.env.SHOP_DATABASE_URL ?? 'nothing')"];
  for (const [name, env, inherit, seen] of [
    ["not-named", {}, undefined, "nothing"],
    ["unset", { SHOP_DATABASE_URL: undefined }, undefined, "nothing"],
    ["named", {}, ["SHOP_DATABASE_URL"], "mongodb://shop.example/live"],
  ]) {
    const log = join(root, `log-shell-${name}`);
    await startProcess({ command, cwd: root, env, inherit, log, keep: () => {} });
    while (!readFileSync(log, "utf8").includes("ended")) await sleep(20);
    ok(readFileSync(log, "utf8").includes(`settings string ${seen}`));
  }
  await rejects(startProcess({ command, cwd: root, inherit: "PATH", log: join(root, "log"), keep: () => {} }), /list of names/u);
});

test("a command that ends on purpose must pass, and may need a moment to take effect", (t) => {
  for (const [code, isOk] of [["setTimeout(() => {}, 20)", true], ["process.exit(3)", false]]) {
    const { app } = project(t, { api: `command: [process.execPath, "-e", ${JSON.stringify(code)}], exits: true, timeout: 4000, ready: () => Date.now() - start > 700` });
    const { ok: found, error } = app("up", "api");
    equal(found, isOk, error);
  }
});

test("a service starts only after its holder is kept, and a group that lost its holder is left alone", async (t) => {
  const root = tree(t, { log: "" });
  const command = ["sh", "-c", "sleep 30 & sleep 30"];
  const settings = { command, cwd: root, log: join(root, "log") };
  const seen = {};
  await startProcess({ ...settings, keep: (holder) => Object.assign(seen, holder) }).catch(() => {});
  await sleep(500);
  ok(isLeft(seen));
  process.kill(seen.pid, "SIGKILL");
  await sleep(300);
  await stopProcesses([seen]);
  ok(isLeft(seen), "the group still runs");
  process.kill(-seen.pid, "SIGKILL");

  const failed = {};
  await startProcess({
    ...settings,
    keep: (holder) => {
      Object.assign(failed, holder);
      throw new Error("not kept");
    },
  }).catch(({ message }) => equal(message, "not kept"));
  await sleep(500);
  equal(isLeft(failed), false);
});

test("a run whose up was killed is broken, and down stops what it started", async (t) => {
  const { root, env, app } = project(t, { extra: "checks: async () => { log('checking'); await new Promise((resolve) => setTimeout(resolve, 60_000)); return []; }," });
  const up = spawn(process.execPath, ["app.mjs", "up"], { cwd: root, env, stdio: "ignore" });
  while (!existsSync(join(root, "log")) || !readFileSync(join(root, "log"), "utf8").includes("checking")) await sleep(20);
  equal(app("status").status, "starting");
  match(app("down").error, /still working/u);
  up.kill("SIGKILL");
  await new Promise((resolve) => up.once("close", resolve));
  equal(app("status").status, "broken");
  deepEqual(app("down").leftRunning, []);
});

test("the door asks for signedIn unless told otherwise", async (t) => {
  const { root } = project(t);
  writeFileSync(join(root, "other.mjs"), 'console.log(\'{ "status": "up", "origins": {} }\');\n');
  await serveDoor({ script: join(root, "other.mjs"), port: 0 }).then(
    () => ok(false),
    ({ message }) => match(message, /signedIn origin/u),
  );
});

const SLEEPER = (name, root) => `import { runApp } from ${APP};
await runApp({ root: ${root}, ports: {}, services: { [${JSON.stringify(name)}]: () => ({ command: ["sleep", "60"], ready: () => true }) } });
`;

test("each checkout has its own run, also with a relative root or a new package name", (t) => {
  const ended = {};
  t.after(() => ended.down?.());
  const env = { ...process.env, XDG_CACHE_HOME: tree(t, {}) };
  const files = { "package.json": '{ "name": "shop" }', "app.mjs": SLEEPER("worker", '"."') };
  const [one, two] = [tree(t, files), tree(t, files)];
  const app = (cwd, command) => JSON.parse(spawnSync(process.execPath, ["app.mjs", command], { cwd, env, encoding: "utf8" }).stdout);
  ended.down = () => app(one, "down");
  equal(app(one, "up").status, "up");
  equal(app(two, "status").status, "down");
  app(two, "down");
  equal(app(one, "status").status, "up");
  writeFileSync(join(one, "package.json"), '{ "name": "store" }');
  equal(app(one, "status").status, "up");
  const { status, artifactDir } = app(one, "down");
  deepEqual([status, artifactDir?.includes("/shop/")], ["down", true]);
});

test("a service cannot take a name that JavaScript uses itself", (t) => {
  const root = tree(t, { "package.json": '{ "name": "shop" }', "app.mjs": SLEEPER("__proto__", "import.meta.dirname") });
  const { stdout, status } = spawnSync(process.execPath, ["app.mjs", "up"], { cwd: root, env: { ...process.env, XDG_CACHE_HOME: join(root, "cache") }, encoding: "utf8" });
  equal(status, 1);
  match(stdout, /Give the service __proto__ another name/);
});

test("up fails when a program does not exist, also when nothing asks the service", (t) => {
  const files = { "package.json": '{ "name": "shop" }', "app.mjs": SLEEPER("worker", '"."').replace('"sleep"', '"no-such-program"') };
  const root = tree(t, files);
  const { stdout } = spawnSync(process.execPath, ["app.mjs", "up"], { cwd: root, env: { ...process.env, XDG_CACHE_HOME: join(root, "cache") }, encoding: "utf8" });
  const { ok: isUp, error, leftRunning } = JSON.parse(stdout);
  deepEqual([isUp, leftRunning], [false, []]);
  match(error, /^worker did not start\. Read /);
});

test("up fails when a service names a folder that does not exist", (t) => {
  const app = SLEEPER("worker", '"."').replace("command:", 'cwd: "apps/missing", command:');
  const root = tree(t, { "package.json": '{ "name": "shop" }', "app.mjs": app });
  const { stdout } = spawnSync(process.execPath, ["app.mjs", "up"], { cwd: root, env: { ...process.env, XDG_CACHE_HOME: join(root, "cache") }, encoding: "utf8" });
  match(JSON.parse(stdout).error, /^worker did not start: there is no folder apps\/missing\./);
});

test("a service stays under its holder when up is killed while it starts", async (t) => {
  const holder = spawn(process.execPath, [join(import.meta.dirname, "..", "testing", "app-holder.ts"), tree(t, {}), "sleep", "60"], {
    detached: true,
    stdio: ["pipe", "ignore", "pipe", "pipe"],
  });
  const service = { pid: holder.pid, identity: identityOf(holder.pid) };
  t.after(() => stopProcesses([service]));
  holder.stdio[3].destroy();
  holder.stdin.end("go");
  const [said] = await once(holder.stderr, "data");
  match(String(said), /Nobody waits/);
  await sleep(300);
  ok(isRunning(service));
  await stopProcesses([service]);
  equal(isLeft(service), false);
});

test("a program that does not report in time counts as not started", async (t) => {
  const cwd = tree(t, {});
  const kept = [];
  t.after(() => stopProcesses(kept));
  const { hasStarted } = await startProcess({ command: ["sleep", "60"], cwd, log: join(cwd, "log"), keep: (service) => kept.push(service), timeout: 0 });
  equal(hasStarted, false);
});

const run = (t, settings) => {
  const ended = {};
  t.after(() => ended.down?.());
  const root = tree(t, { "package.json": '{ "name": "shop" }', "server.mjs": SERVER, "app.mjs": `import { runApp } from ${APP};\nawait runApp({ root: ".", ${settings} });\n` });
  const env = { ...process.env, XDG_CACHE_HOME: join(root, "cache") };
  const app = (command) => JSON.parse(spawnSync(process.execPath, ["app.mjs", command], { cwd: root, env, encoding: "utf8" }).stdout);
  ended.down = () => app("down");
  return { root, app };
};

test("up refuses an app in usual that apps does not name, and a package without a name", (t) => {
  const { root, app } = run(t, 'ports: {}, services: { worker: () => ({ command: ["sleep", "60"] }) }, apps: { all: ["worker"] }, usual: ["al"]');
  const { ok: isOk, status, error } = app("up");
  deepEqual([isOk, status, error], [false, "failed", "Add al to apps, or take it out of usual."]);
  writeFileSync(join(root, "app.mjs"), readFileSync(join(root, "app.mjs"), "utf8").replace('["al"]', '["all"]'));
  writeFileSync(join(root, "package.json"), "{}");
  equal(app("up").error, "Give package.json a name.");
});

test("a process number that no service can have is never left running", () => {
  for (const pid of [0, -1, undefined, null]) equal(isLeft({ pid, identity: "" }), false, String(pid));
});

test("up does not wait longer than the timeout for a slow ready", (t) => {
  const { app } = run(t, `ports: {}, services: { worker: () => ({ command: ["sleep", "60"], timeout: 500, ready: () => new Promise((done) => setTimeout(done, 30_000, true)) }) }`);
  const start = Date.now();
  const { error, leftRunning } = app("up");
  match(error, /^worker did not start: no answer in time\. Read /);
  deepEqual(leftRunning, []);
  ok(Date.now() - start < 15_000);
});

test("up fails when a service ends while the project's own checks run", (t) => {
  const { app } = run(
    t,
    `ports: {}, services: { worker: () => ({ command: ["sleep", "1"], ready: () => true }) }, checks: () => new Promise((done) => setTimeout(done, 1500, []))`,
  );
  match(app("up").error, /worker runs/);
});

test("the door does not lead to a run that is broken", async (t) => {
  const { root } = project(t);
  writeFileSync(join(root, "other.mjs"), 'console.log(\'{ "ok": false, "status": "broken", "origins": { "signedIn": "http://localhost:1" } }\');\n');
  await serveDoor({ script: join(root, "other.mjs"), port: 0 }).then(
    () => ok(false),
    ({ message }) => match(message, /something is wrong/u),
  );
});

test("a holder finds the children of a service that has its own PATH", (t) => {
  const { app } = run(
    t,
    `ports: {}, services: { worker: () => ({ command: ["/bin/sh", "-c", "/bin/sleep 60 & exit 1"], env: { PATH: "/nowhere" }, timeout: 3000, ready: () => false }) }`,
  );
  deepEqual(app("up").leftRunning, []);
});

test("up fails when ready never answers", (t) => {
  const { app } = run(t, `ports: {}, services: { worker: () => ({ command: ["sleep", "60"], timeout: 500, ready: () => new Promise(() => {}) }) }`);
  const { error, leftRunning } = app("up");
  match(error, /no answer in time/);
  deepEqual(leftRunning, []);
});
