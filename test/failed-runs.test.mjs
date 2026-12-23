import { equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { RATCHET_VERSION } from "../core/ratchet.mjs";
import { initRepo } from "./git.mjs";

const jigo = join(import.meta.dirname, "..");
const cli = join(jigo, "bin", "jigo");

const FAKES = `
import { runNavigationTest } from ${JSON.stringify(pathToFileURL(join(jigo, "web", "navigation.mjs")).href)};
let waitFor = async () => {};
let prepare = async () => {};
const locator = { first: () => locator, waitFor: () => waitFor(), click: async () => {}, isVisible: async () => false };
const page = {
  setDefaultTimeout() {},
  route: async () => {},
  waitForEvent: async () => {},
  goto: async () => {},
  locator: () => locator,
  evaluateHandle: async () => ({ evaluate: async () => true }),
  waitForURL: async () => {},
};
const context = { newPage: async () => page, close: async () => {} };
const modules = {
  next: () => ({
    async prepare() {
      process.on("uncaughtException", (error) => console.error("next logged", error.message));
      process.on("unhandledRejection", (error) => console.error("next logged", error.message));
      await prepare();
    },
    close: async () => {},
    getRequestHandler: () => () => {},
  }),
  chromium: { launch: async () => ({ newContext: async () => context, close: async () => {} }) },
  instant: (_page, fn) => fn(),
};
const routes = [{ name: "Item", from: "/", to: "/item", skeleton: "div", content: "article" }];
const timeout = async () => { throw new Error("Timeout 10000ms exceeded"); };
`;

function createApp(t, script, { build = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), "jigo-nav-run-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text, mode) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text, { mode });
  };
  initRepo(root, ["-b", "main"]);
  write("package.json", '{"type":"module"}\n');
  write("node_modules/playwright/package.json", '{"main":"index.cjs"}\n');
  write("node_modules/playwright/index.cjs", "exports.chromium = { executablePath: () => __filename };\n");
  write("bin/pnpm", `#!/bin/sh\nexit ${build}\n`, 0o755);
  write("src/lib/navigation.ts", FAKES + script);
  const env = { ...process.env, PATH: `${join(root, "bin")}${delimiter}${process.env.PATH}` };
  return {
    root,
    navigation: (...args) => spawnSync(cli, ["navigation", ...args], { cwd: root, env, encoding: "utf8" }),
    direct: () => spawnSync(process.execPath, ["src/lib/navigation.ts"], { cwd: root, env, encoding: "utf8" }),
  };
}

const PASS = "await runNavigationTest({ modules, routes });\n";

test("jigo navigation exits 0 when every route passes", (t) => {
  const app = createApp(t, PASS);
  const result = app.navigation("--force");
  equal(result.status, 0, result.stderr);
  match(result.stdout, /Item navigation passed/);
  equal(app.direct().status, 0);
});

const FAILURES = {
  "a route times out": `waitFor = timeout;\n${PASS}`,
  "a route fails in a run nobody awaits": "waitFor = timeout;\nvoid runNavigationTest({ modules, routes });\n",
  "the server does not start": `prepare = timeout;\n${PASS}`,
  "the run has no routes": "await runNavigationTest({ modules, routes: [] });\n",
  "the script crashes during the run": `waitFor = () => new Promise((resolve) => { setTimeout(() => { setTimeout(resolve, 5); throw new Error("crash"); }, 1); });\n${PASS}`,
  "the script crashes after the run": `${PASS}throw new Error("crash");\n`,
  "one of two runs fails": `await runNavigationTest({ modules, routes: [] }).catch(() => {});\n${PASS}`,
};

for (const [name, script] of Object.entries(FAILURES))
  test(`a navigation test exits non-zero when ${name}`, (t) => {
    const app = createApp(t, script);
    equal(app.navigation("--force").status, 1);
    equal(app.direct().status, 1);
  });

const FALSE_PASSES = {
  "the script tests nothing": ["", /No navigation test ran/],
  "the script hides the failure": [
    "waitFor = timeout;\nawait runNavigationTest({ modules, routes }).catch(() => process.exit(0));\n",
    /failed or never finished/,
  ],
  "the run never finishes": [
    "prepare = () => new Promise(() => {});\nvoid runNavigationTest({ modules, routes });\n",
    /failed or never finished/,
  ],
};

for (const [name, [script, message]] of Object.entries(FALSE_PASSES))
  test(`jigo navigation rejects an exit code of 0 when ${name}`, (t) => {
    const app = createApp(t, script);
    equal(app.direct().status, 0);
    const result = app.navigation("--force");
    equal(result.status, 1);
    match(result.stderr, message);
  });

test("jigo navigation exits non-zero when the script is killed or the build fails", (t) => {
  equal(createApp(t, 'process.kill(process.pid, "SIGKILL");\n').navigation("--force").status, 1);
  equal(createApp(t, PASS, { build: 3 }).navigation("--force").status, 3);
});

test("jigo navigation runs the test when git cannot list the changes", (t) => {
  const app = createApp(t, `waitFor = timeout;\n${PASS}`);
  const git = (...args) => execFileSync("git", args, { cwd: app.root });
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "Init");
  git("config", "diff.orderFile", join(app.root, "missing"));
  const result = app.navigation("main");
  equal(result.status, 1);
  match(result.stderr, /Timeout 10000ms exceeded/);
});

test("jigo check fails when ratchet lint stops without naming an error", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-lint-stops-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initRepo(root);
  const dir = join(root, ".git", "cache", "mapringg-jigo", `ratchet-${RATCHET_VERSION}`);
  mkdirSync(dir, { recursive: true });
  const report = JSON.stringify({ diagnostics: [], summary: { always_loaded_tokens: 1 } });
  const check = (end) => {
    writeFileSync(
      join(dir, "ratchet"),
      `#!/bin/sh\n[ "$1" = --version ] && echo "ratchet ${RATCHET_VERSION}" && exit\necho '${report}'\n${end}\n`,
      { mode: 0o755 },
    );
    const env = { ...process.env, XDG_CACHE_HOME: join(root, ".git", "cache") };
    return spawnSync(cli, ["check"], { cwd: root, env, encoding: "utf8" }).stderr;
  };
  equal(check("exit 0").includes("ratchet lint stopped"), false);
  match(check("exit 2"), /ratchet lint stopped with exit code 2 but named no error/);
  match(check("kill -9 $$"), /ratchet lint stopped with SIGKILL but named no error/);
});
