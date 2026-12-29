import { deepEqual, equal, match, ok } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { serveDoor } from "../testing/launcher.mjs";
import { tree } from "./tree.mjs";

const APP = JSON.stringify(join(import.meta.dirname, "..", "testing", "app.mjs"));
const SERVER = `import { createServer } from "node:http";
import { spawn } from "node:child_process";
if (process.env.CHILD) spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
if (process.env.STUBBORN) process.on("SIGTERM", () => {});
if (process.env.FAIL) process.exit(1);
createServer((request, response) => {
  response.end(JSON.stringify({ name: process.env.NAME, agent: process.env.CLAUDE_TEST ?? null }));
}).listen(Number(process.env.PORT), process.env.HOST ?? "127.0.0.1");
`;

function project(t, { host = "127.0.0.1", fail = "", extra = "" } = {}) {
  const ended = {};
  t.after(() => ended.down?.());
  const root = tree(t, {
    "package.json": '{ "name": "shop" }',
    "apps/api/server.mjs": SERVER,
    "app.mjs": `import { appendFileSync } from "node:fs";
import { runApp } from ${APP};
const log = (line) => appendFileSync(${"`${import.meta.dirname}/log`"}, line + "\\n");
const service = (name, port, env = {}) => ({ command: [process.execPath, "server.mjs"], cwd: "apps/api", shows: name, env: { NAME: name, PORT: port, ...env } });
await runApp({
  root: import.meta.dirname,
  ports: { api: 24000, signedIn: 24300 },
  options: { built: { type: "boolean" } },
  apps: { api: ["api"], web: ["api", "signedIn"] },
  services: {
    api: ({ ports }) => service("api", ports.api, { CHILD: "1", STUBBORN: "" }),
    signedIn: ({ ports }) => service("signedIn", ports.signedIn, { HOST: ${JSON.stringify(host)}, FAIL: ${JSON.stringify(fail)} }),
  },
  prepare: (run, keep) => { log("prepare"); keep({ database: "one" }); },
  cleanup: ({ data }) => { log("cleanup " + data.database); return []; },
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
    deepEqual([code, status, error], [1, "failed", "Usage: bun run app <up [api|web ...] [--built] | status | doctor | down>"]);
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

test("a service that dies breaks the run, and the next up starts it again", (t) => {
  const { root, app } = project(t);
  const { artifactDir } = app("up");
  const [file] = [join(root, "cache/verification/shop/runs")].flatMap((dir) => spawnSync("sh", ["-c", `ls ${dir}/app-*.json`], { encoding: "utf8" }).stdout.trim().split("\n"));
  const { services } = JSON.parse(readFileSync(file, "utf8"));
  process.kill(-services.signedIn.pid, "SIGKILL");
  spawnSync("sleep", ["0.2"]);
  const broken = app("status");
  deepEqual([broken.code, broken.status], [1, "broken"]);
  const run = app("up");
  equal(run.ok, true, JSON.stringify(run));
  ok(run.artifactDir !== artifactDir);
});

test("a run whose up was killed is broken, and down stops what it started", async (t) => {
  const { root, env, app } = project(t, { extra: "checks: async () => { log('checking'); await new Promise((resolve) => setTimeout(resolve, 60_000)); return []; }," });
  const up = spawn(process.execPath, ["app.mjs", "up"], { cwd: root, env, stdio: "ignore" });
  while (!existsSync(join(root, "log")) || !readFileSync(join(root, "log"), "utf8").includes("checking")) await sleep(20);
  equal(app("status").status, "starting");
  match(app("down").error, /still starting/u);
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
