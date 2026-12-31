import { deepEqual, equal, match, rejects, throws } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { findLauncher, launcherService, launcherStatus, serveDoor } from "../testing/launcher.ts";
import { tree } from "./tree.mjs";

const jigo = join(import.meta.dirname, "..");

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-e2e-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function fakeLauncher(t, { up = { status: "up", ok: true }, code = 0 } = {}) {
  const dir = scratch(t);
  const script = join(dir, "app.mjs");
  const log = join(dir, "log");
  const state = join(dir, "state");
  writeFileSync(
    script,
    `import { appendFileSync, existsSync, rmSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, args.join(" ") + "\\n");
const state = ${JSON.stringify(state)};
if (args[0] === "status") {
  const up = existsSync(state);
  console.log(JSON.stringify(up ? { ok: true, status: "up", origins: { proxy: "http://localhost:3100" } } : { status: "down" }));
} else if (args[0] === "down") rmSync(state, { force: true });
else {
  writeFileSync(state, "");
  console.log(${JSON.stringify(JSON.stringify(up))});
  process.exitCode = ${code};
}
`,
  );
  return { script, state, ran: () => readFileSync(log, "utf8").trim().split("\n") };
}

const start = (options) =>
  launcherService({ startupTimeout: 1000, ...options }).start({ signal: AbortSignal.timeout(20_000) });

test("the launcher service starts a fresh run with its flags and always stops it", async (t) => {
  const { script, ran } = fakeLauncher(t);
  const run = start({ script, up: ["up", "--replay"] });
  deepEqual(await run.next(), { value: {}, done: false });
  deepEqual(ran(), ["status", "up --replay"]);
  await run.next();
  deepEqual(ran(), ["status", "up --replay", "down"]);
});

test("the launcher service refuses a run it did not start and leaves it up", async (t) => {
  const { script, state, ran } = fakeLauncher(t);
  writeFileSync(state, "");
  await rejects(start({ script }).next(), /already up/);
  deepEqual(ran(), ["status"]);
  equal(existsSync(state), true);
});

test("the launcher service cancelled before it starts a run stops nothing", async (t) => {
  const { script, ran } = fakeLauncher(t);
  const cancel = new AbortController();
  const starting = launcherService({ script, startupTimeout: 1000 }).start({ signal: cancel.signal }).next();
  cancel.abort();
  await rejects(starting, { name: "AbortError" });
  equal(existsSync(join(script, "..", "log")) && ran().includes("down"), false);
});

test("the launcher service cancelled during up runs down only after up has ended", async (t) => {
  const dir = scratch(t);
  const script = join(dir, "app.mjs");
  const log = join(dir, "log");
  writeFileSync(
    script,
    `import { appendFileSync } from "node:fs";
const log = (line) => appendFileSync(${JSON.stringify(log)}, line + "\\n");
const [command] = process.argv.slice(2);
if (command === "status") console.log('{"status":"down"}');
else if (command === "down") log("down");
else {
  process.on("SIGTERM", () => setTimeout(() => process.exit(log("up ended")), 300));
  log("up");
  setInterval(() => {}, 1000);
}
`,
  );
  const cancel = new AbortController();
  const starting = launcherService({ script, startupTimeout: 1000 }).start({ signal: cancel.signal }).next();
  const rejected = rejects(starting, { name: "AbortError" });
  while (!existsSync(log)) await new Promise((resolve) => setTimeout(resolve, 10));
  cancel.abort();
  await rejected;
  equal(readFileSync(log, "utf8"), "up\nup ended\ndown\n");
});

test("the launcher service stops a run that is not ok and says why", async (t) => {
  for (const options of [{ up: { ok: false, failing: "vpn" } }, { up: { ok: true, failing: "vpn" }, code: 1 }]) {
    const { script, state } = fakeLauncher(t, options);
    await rejects(start({ script }).next(), /up failed: .*vpn/);
    equal(existsSync(state), false);
  }
});

async function openPort() {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("the door sends every request to the signed-in origin with its method kept", async (t) => {
  const { script, state } = fakeLauncher(t);
  const port = await openPort();
  const door = join(scratch(t), "door.mjs");
  writeFileSync(
    door,
    `import { serveDoor } from ${JSON.stringify(join(jigo, "testing", "launcher.ts"))};
await serveDoor({ script: ${JSON.stringify(script)}, origin: "proxy", home: "/sign-in", port: ${port} });
for (const [path, method] of [["/", "GET"], ["/visits?day=1", "POST"]]) {
  const { status, headers } = await fetch("http://127.0.0.1:${port}" + path, { method, redirect: "manual" });
  console.log(status, headers.get("location"));
}
process.exit();
`,
  );
  const closed = spawnSync(process.execPath, [door], { encoding: "utf8" });
  match(closed.stderr, /not up with a proxy origin/);
  writeFileSync(state, "");
  const { stdout, stderr } = spawnSync(process.execPath, [door], { encoding: "utf8" });
  equal(stdout, "307 http://localhost:3100/sign-in\n307 http://localhost:3100/visits?day=1\n", stderr);
  await rejects(serveDoor({ script, origin: "web", port }), /not up with a web origin/);
});

test("the launcher is found from any folder of the project, and only when there is one", (t) => {
  const script = ".claude/skills/verify-shop/scripts/app.ts";
  const root = tree(t, { [script]: "", "apps/web/e2e/shared/a.ts": "" });
  equal(findLauncher(join(root, "apps/web/e2e/shared")), join(root, script));
  equal(findLauncher(root), join(root, script));
  const two = tree(t, { [script]: "", ".claude/skills/verify-old/scripts/app.mjs": "" });
  throws(() => findLauncher(two), /There are more/u);
  throws(() => findLauncher(tree(t, { "a.txt": "" })), /There is none/u);
});

const origins = { parse: (value) => value.origins };

test("the launcher's status is checked by a schema, asked once, and refused unless all is well", async (t) => {
  const { script, state, ran } = fakeLauncher(t);
  await rejects(launcherStatus(origins, { script }), /not up/u);
  writeFileSync(state, "");
  deepEqual(await launcherStatus(origins, { script }), { proxy: "http://localhost:3100" });
  const wrong = { parse: () => { throw new TypeError("no api"); } };
  await rejects(launcherStatus(wrong, { script }), /no api/u);
  deepEqual(await Promise.all([1, 2].map(() => launcherStatus(origins, { script }))), [1, 2].map(() => ({ proxy: "http://localhost:3100" })));
  deepEqual(ran(), ["status", "status", "status"]);
  const broken = join(scratch(t), "app.mjs");
  writeFileSync(broken, 'console.log(JSON.stringify({ ok: false, status: "broken" }));');
  await rejects(launcherStatus(origins, { script: broken }), /something is wrong/u);
});
