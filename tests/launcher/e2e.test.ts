import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { launcherService } from "../../tools/launcher/launcher.ts";
import type { LauncherServiceOptions } from "../../tools/launcher/launcher.ts";
import { reservePorts } from "../../tools/launcher/ports.ts";
import { serveDoor } from "../../tools/launcher/serve-door.ts";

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

test("the launcher service refuses a run it did not start and leaves it up", async () => {
  expect.hasAssertions();
  const { script, state, ran } = fakeLauncher();
  writeFileSync(state, "");
  await expect(start({ script }).next()).rejects.toThrow(/already up/u);
  expect(ran()).toStrictEqual(["status"]);
  expect(existsSync(state)).toBe(true);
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
