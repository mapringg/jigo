import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vitest";
import { z } from "zod/v4";

import {
  launcherService,
  launcherStatus,
} from "../../tools/launcher/launcher.ts";
import type { LauncherServiceOptions } from "../../tools/launcher/launcher.ts";
import { reservePorts } from "../../tools/launcher/ports.ts";
import { findLauncher } from "../../tools/launcher/script.ts";
import { serveDoor } from "../../tools/launcher/serve-door.ts";
import { tree } from "../tree.ts";

const jigo = path.join(import.meta.dirname, "../..");

function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "jigo-e2e-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

type Fake = { readonly up?: unknown; readonly code?: number };

function fakeLauncher({
  up = { status: "up", ok: true },
  code = 0,
}: Fake = {}) {
  const dir = scratch();
  const script = path.join(dir, "app.mjs");
  const log = path.join(dir, "log");
  const state = path.join(dir, "state");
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
  return {
    script,
    state,
    ran: () => readFileSync(log, "utf8").trim().split("\n"),
  };
}

const start = (options: Pick<LauncherServiceOptions, "script" | "up">) =>
  launcherService({ startupTimeout: 1000, ...options }).start({
    signal: AbortSignal.timeout(20_000),
  });

test("the launcher service starts a fresh run with its flags and always stops it", async () => {
  expect.hasAssertions();
  const { script, ran } = fakeLauncher();
  const run = start({ script, up: ["up", "--replay"] });
  await expect(run.next()).resolves.toStrictEqual({ value: {}, done: false });
  expect(ran()).toStrictEqual(["status", "up --replay"]);
  await run.next();
  expect(ran()).toStrictEqual(["status", "up --replay", "down"]);
});

test("a run ends also when its test runner and the whole group of it are killed", async () => {
  expect.hasAssertions();
  const { script, state, ran } = fakeLauncher();
  const service = path.join(jigo, "tools/launcher/launcher.ts");
  const runner = spawn(
    process.execPath,
    [
      "-e",
      `const { launcherService } = await import(${JSON.stringify(service)});
const signal = new AbortController().signal;
await launcherService({ script: ${JSON.stringify(script)}, startupTimeout: 1000 }).start({ signal }).next();
console.log("up");
setInterval(() => {}, 1000);`,
    ],
    { detached: true, stdio: ["ignore", "pipe", "inherit"] },
  );
  runner.on("error", expect.unreachable);
  onTestFinished(() => void runner.kill("SIGKILL"));
  await once(runner.stdout, "data");
  expect(existsSync(state)).toBe(true);
  process.kill(-Number(runner.pid), "SIGKILL");
  await expect.poll(() => existsSync(state), { timeout: 10_000 }).toBe(false);
  expect(ran()).toStrictEqual(["status", "up", "down"]);
});

test("the launcher service refuses a run it did not start and leaves it up", async () => {
  expect.hasAssertions();
  const { script, state, ran } = fakeLauncher();
  writeFileSync(state, "");
  await expect(start({ script }).next()).rejects.toThrow(/already up/u);
  expect(ran()).toStrictEqual(["status"]);
  expect(existsSync(state)).toBe(true);
});

test("the launcher service cancelled before it starts a run stops nothing", async () => {
  expect.hasAssertions();
  const { script, ran } = fakeLauncher();
  const cancel = new AbortController();
  const starting = launcherService({ script, startupTimeout: 1000 })
    .start({ signal: cancel.signal })
    .next();
  cancel.abort();
  await expect(starting).rejects.toMatchObject({ name: "AbortError" });
  expect(
    existsSync(path.join(script, "..", "log")) && ran().includes("down"),
  ).toBe(false);
});

test("the launcher service cancelled during up runs down only after up has ended", async () => {
  expect.hasAssertions();
  const dir = scratch();
  const script = path.join(dir, "app.mjs");
  const log = path.join(dir, "log");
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
  const starting = launcherService({ script, startupTimeout: 1000 })
    .start({ signal: cancel.signal })
    .next();
  const ended = Promise.allSettled([starting]);
  while (!existsSync(log)) {
    await sleep(10);
  }
  cancel.abort();
  await ended;
  await expect(starting).rejects.toMatchObject({ name: "AbortError" });
  expect(readFileSync(log, "utf8")).toBe("up\nup ended\ndown\n");
});

test("the launcher service stops a run that is not ok and says why", async () => {
  expect.hasAssertions();
  for (const options of [
    { up: { ok: false, failing: "vpn" } },
    { up: { ok: true, failing: "vpn" }, code: 1 },
  ]) {
    const { script, state } = fakeLauncher(options);
    await expect(start({ script }).next()).rejects.toThrow(/up failed: .*vpn/u);
    expect(existsSync(state)).toBe(false);
  }
  const script = path.join(scratch(), "app.mjs");
  writeFileSync(
    script,
    `const [command] = process.argv.slice(2);
console.log(JSON.stringify({ status: "down", ok: false, reason: command + " is broken" }));
process.exitCode = command === "status" ? 0 : 1;
`,
  );
  await expect(start({ script }).next()).rejects.toThrow(
    /up is broken.*down is broken/su,
  );
});

async function openPort() {
  const { port } = await reservePorts({ port: 23_000 });
  return port;
}

test("the door sends every request to the signed-in origin with its method kept", async () => {
  expect.hasAssertions();
  const { script, state } = fakeLauncher();
  const port = await openPort();
  const door = path.join(scratch(), "door.mjs");
  writeFileSync(
    door,
    `import { serveDoor } from ${JSON.stringify(path.join(jigo, "tools/launcher/serve-door.ts"))};
await serveDoor({ script: ${JSON.stringify(script)}, origin: "proxy", home: "/sign-in", port: ${port} });
for (const [path, method] of [["/", "GET"], ["/visits?day=1", "POST"]]) {
  const { status, headers } = await fetch("http://127.0.0.1:${port}" + path, { method, redirect: "manual" });
  console.log(status, headers.get("location"));
}
process.exit();
`,
  );
  const closed = spawnSync(process.execPath, [door], { encoding: "utf8" });
  expect(closed.stderr).toMatch(/not up with a proxy origin/u);
  writeFileSync(state, "");
  const { stdout, stderr } = spawnSync(process.execPath, [door], {
    encoding: "utf8",
  });
  expect(stdout, stderr).toBe(
    "307 http://localhost:3100/sign-in\n307 http://localhost:3100/visits?day=1\n",
  );
  await expect(serveDoor({ script, origin: "web", port })).rejects.toThrow(
    /not up with a web origin/u,
  );
});

test("the door ends by itself when the test run is killed", async () => {
  expect.hasAssertions();
  const up = { status: "up", ok: true, origins: { web: "http://localhost:1" } };
  const cwd = tree({
    ".claude/skills/verify-shop/scripts/app.mjs": `console.log(${JSON.stringify(JSON.stringify(up))})`,
  });
  const port = await openPort();
  const door = [
    path.join(jigo, "tools/launcher/door.ts"),
    "web",
    "/",
    String(port),
  ];
  const run = spawn(
    process.execPath,
    [
      "-e",
      `require("node:child_process").spawn(process.execPath, ${JSON.stringify(door)}, { detached: true }); setInterval(() => {}, 1000);`,
    ],
    { cwd },
  );
  run.on("error", expect.unreachable);
  const isOpen = async () =>
    fetch(`http://127.0.0.1:${port}`, { redirect: "manual" }).then(
      () => true,
      () => false,
    );
  await expect.poll(isOpen, { timeout: 10_000 }).toBe(true);
  run.kill("SIGKILL");
  await expect.poll(isOpen, { timeout: 10_000 }).toBe(false);
});

test("the launcher is found from any folder of the project, and only when there is one", () => {
  expect.hasAssertions();
  const script = ".claude/skills/verify-shop/scripts/app.ts";
  const root = tree({ [script]: "", "apps/web/e2e/shared/a.ts": "" });
  const found = path.join(root, script);
  expect(findLauncher(path.join(root, "apps/web/e2e/shared"))).toBe(found);
  expect(findLauncher(root)).toBe(found);
  const two = tree({
    [script]: "",
    ".claude/skills/verify-old/scripts/app.mjs": "",
  });
  expect(() => findLauncher(two)).toThrow(/There are more/u);
  expect(() => findLauncher(tree({ "a.txt": "" }))).toThrow(/There is none/u);
});

test("the launcher's status is checked by a schema, asked once, and refused unless all is well", async () => {
  expect.hasAssertions();
  const origins = z.object({ origins: z.object({ proxy: z.string() }) });
  const { script, state, ran } = fakeLauncher();
  await expect(launcherStatus(origins, { script })).rejects.toThrow(/not up/u);
  writeFileSync(state, "");
  const up = { origins: { proxy: "http://localhost:3100" } };
  await expect(launcherStatus(origins, { script })).resolves.toStrictEqual(up);
  const wrong = {
    parse: () => {
      throw new TypeError("no api");
    },
  };
  await expect(launcherStatus(wrong, { script })).rejects.toThrow(/no api/u);
  await expect(
    Promise.all([1, 2].map(async () => launcherStatus(origins, { script }))),
  ).resolves.toStrictEqual([up, up]);
  expect(ran()).toStrictEqual(["status", "status", "status"]);
  const broken = path.join(scratch(), "app.mjs");
  writeFileSync(
    broken,
    'console.log(JSON.stringify({ ok: false, status: "broken" }));',
  );
  await expect(launcherStatus(origins, { script: broken })).rejects.toThrow(
    /something is wrong/u,
  );
});
