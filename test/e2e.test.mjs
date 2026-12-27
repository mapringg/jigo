import { deepEqual, equal, match, rejects } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { changedAreas } from "../testing/areas.mjs";
import { launcherService, serveDoor } from "../testing/launcher.mjs";

const jigo = join(import.meta.dirname, "..");
const TESTS = [
  { id: "pay", tags: ["payment"] },
  { id: "shell", tags: ["shell"] },
  { id: "both", tags: ["payment", "shell"] },
  { id: "partly", tags: ["reports", "shell"] },
  { id: "untagged", tags: [] },
  { id: "unmapped", tags: ["reports"] },
];
const { filter } = changedAreas({
  "apps/web/src": ["shell"],
  "apps/web/src/visits/": ["payment"],
  "apps/web/src/account/": ["account"],
  "apps/site/": [],
});

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-e2e-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function judge(...files) {
  const { exclude, note } = filter(TESTS, { changes: { files } });
  return { runs: TESTS.map(({ id }) => id).filter((id) => !(id in exclude)), note };
}

test("a change runs the tests of its closest area and every test no area names", () => {
  deepEqual(judge("apps/web/src/visits/pay.ts"), {
    runs: ["pay", "both", "partly", "untagged", "unmapped"],
    note: undefined,
  });
  deepEqual(judge("apps/web/src/lib/x.ts").runs, ["shell", "both", "partly", "untagged", "unmapped"]);
  deepEqual(judge("apps/site/a.ts", "docs/guide.md").runs, ["partly", "untagged", "unmapped"]);
  deepEqual(judge("apps/web/src/visits/copy.md").runs, ["pay", "both", "partly", "untagged", "unmapped"]);
});

test("a change in no area runs every test, whatever else changed", () => {
  const all = TESTS.map(({ id }) => id);
  for (const file of ["pnpm-lock.yaml", "apps/web/src-old/x.ts", "apps/website/x.ts"])
    deepEqual(judge("apps/site/a.ts", file), { runs: all, note: `${file} is in no area, so every test runs` });
});

test("an area whose tag no test carries is named", () => {
  deepEqual(judge("apps/web/src/account/a.ts"), {
    runs: ["partly", "untagged", "unmapped"],
    note: "no test here is tagged account",
  });
});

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
  console.log(JSON.stringify(up ? { status: "up", origins: { proxy: "http://localhost:3100" } } : { status: "down" }));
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
    `import { serveDoor } from ${JSON.stringify(join(jigo, "testing", "launcher.mjs"))};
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
