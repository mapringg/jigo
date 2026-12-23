import { deepEqual, equal, match, rejects, throws } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { changedAreas } from "../testing/areas.mjs";
import { explorers } from "../testing/explorers.mjs";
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

function fakeLauncher(t, { up = { status: "up", ok: true }, code = 0, running = {} } = {}) {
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
  console.log(JSON.stringify(up ? { status: "up", origins: { proxy: "http://localhost:3100" }, ...${JSON.stringify(running)} } : { status: "down" }));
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

function exploreRunning(t, command) {
  const { env, argv } = process;
  t.after(() => Object.assign(process, { env, argv }));
  process.env = { ...env, EXPLORE_RUNNING: "1" };
  process.argv = [...argv.slice(0, 2), command];
}

test("exploring with EXPLORE_RUNNING shares a healthy run and leaves it up", async (t) => {
  exploreRunning(t, "explore");
  const { script, state, ran } = fakeLauncher(t, { running: { ok: true, up: ["up", "--replay"] } });
  const options = { script, up: ["up", "--replay"] };
  await rejects(start(options).next(), /Start it once with: up --replay$/);
  writeFileSync(state, "");
  const sharing = start(options);
  deepEqual(await sharing.next(), { value: {}, done: false });
  deepEqual(await sharing.next(), { value: undefined, done: true });
  await rejects(start({ script }).next(), /started with "up --replay", not "up"/);
  deepEqual(ran(), ["status", "status", "status"]);
  equal(existsSync(state), true);
});

test("exploring never shares a run that is not healthy or hides its flags", async (t) => {
  exploreRunning(t, "explore");
  for (const [running, reason] of [
    [{ ok: true }, /status must report up/],
    [{ ok: false, up: ["up"] }, /up but not healthy/],
  ]) {
    const { script, state } = fakeLauncher(t, { running });
    writeFileSync(state, "");
    await rejects(start({ script }).next(), reason);
    equal(existsSync(state), true);
  }
});

test("a saved test run never shares a running launcher", async (t) => {
  exploreRunning(t, "run");
  const { script, state } = fakeLauncher(t);
  writeFileSync(state, "");
  await rejects(start({ script }).next(), /already up/);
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

const FAKE_CLAUDE = `const executor = (seen) => ({
  runStep: async (context) => ({ ...seen, context }),
  answer: async (question) => ({ ...seen, question }),
  extend: (extension) => executor({ ...seen, extension }),
});
export const claudeCode = (options) => executor({ options });
`;
const FAKE_OPENCODE = `export const opencodeConsole = (id) => ({
  doGenerate: async (call) => ({ id, call }),
  doStream: async (call) => ({ id, call }),
});
`;

function explorerApp(t, agent, { installed = true, key = "fake" } = {}) {
  const dir = scratch(t);
  const add = (name, exports, file, source) => {
    const folder = join(dir, "node_modules", name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "package.json"), JSON.stringify({ name, type: "module", exports }));
    writeFileSync(join(folder, file), source);
  };
  writeFileSync(join(dir, "package.json"), "{}");
  if (installed) {
    add("@e2e-dev/acp", { ".": "./index.js" }, "index.js", FAKE_CLAUDE);
    add("e2e", { "./oauth/opencode-console": "./console.js" }, "console.js", FAKE_OPENCODE);
  }
  const cwd = process.cwd();
  const { env } = process;
  t.after(() => {
    process.chdir(cwd);
    process.env = env;
  });
  process.chdir(dir);
  process.env = { ...(agent && { EXPLORE_AGENT: agent }), ...(key && { OPENCODE_API_KEY: key }) };
}

const SHOP = { context: "This is a shop.", personas: { rushed: "You are in a hurry." } };

test("Claude explores by default and takes a persona through its own options", async (t) => {
  explorerApp(t);
  const agents = explorers(SHOP);
  deepEqual(Object.keys(agents), ["default", "rushed"]);
  for (const agent of Object.values(agents)) {
    deepEqual(Object.keys(agent).toSorted(), ["context", "executor"]);
    equal(agent.context, SHOP.context);
  }
  const options = { model: "sonnet", env: { CLAUDE_CODE_EXECUTABLE: "claude" } };
  deepEqual(await agents.default.executor.runStep("step"), { options, context: "step" });
  const persona = { ...options, system: SHOP.personas.rushed };
  const extended = agents.rushed.executor.extend("tools");
  deepEqual(await extended.runStep("step"), { options: persona, extension: "tools", context: "step" });
  deepEqual(await extended.answer("why"), { options: persona, extension: "tools", question: "why" });
});

test("OpenCode explores with its Go model at high effort and is told the answer's schema", async (t) => {
  explorerApp(t, "opencode");
  const agents = explorers(SHOP);
  const { model, ...settings } = agents.rushed;
  deepEqual(settings, {
    providerOptions: { opencode: { reasoningEffort: "high" } },
    system: SHOP.personas.rushed,
    context: SHOP.context,
  });
  equal("system" in agents.default, false);
  const plain = { prompt: [], providerOptions: settings.providerOptions };
  deepEqual(await model.doGenerate(plain), { id: "go/deepseek-v4.1-flash", call: plain });
  const schema = { type: "object" };
  const { call } = await model.doStream({ ...plain, responseFormat: { type: "json", name: "answer", schema } });
  equal("responseFormat" in call, false);
  match(call.prompt[0].content[0].text, /matches this JSON schema[^]*\{"type":"object"\}$/);
  deepEqual(call.providerOptions.opencode, {
    reasoningEffort: "high",
    response_format: { type: "json_schema", json_schema: { name: "answer", schema, strict: true } },
  });
});

test("a config loads without the explore packages, and exploring names the missing one", async (t) => {
  explorerApp(t, "claude", { installed: false });
  await rejects(explorers(SHOP).default.executor.runStep("step"), /^Error: Install @e2e-dev\/acp in this workspace/);
});

test("exploring with OpenCode without its key names the key", async (t) => {
  explorerApp(t, "opencode", { key: "" });
  await rejects(explorers(SHOP).default.model.doGenerate({ prompt: [] }), /^Error: Set OPENCODE_API_KEY to explore/);
});

test("an unknown explore agent is refused", (t) => {
  explorerApp(t, "gemini");
  throws(() => explorers(SHOP), /EXPLORE_AGENT must be claude or opencode, not gemini\./);
});
