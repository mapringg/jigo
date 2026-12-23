import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { run } from "./ratchet.mjs";

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeApp(app) {
  if (!app || app === ".") return ".";
  return app.replace(/^\.\//, "").replace(/\/+$/, "") || ".";
}

export function parseNavigationArgs(argv) {
  const options = {
    base: undefined,
    app: undefined,
    script: undefined,
    watch: [],
    force: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") options.help = true;
    else if (arg === "--force") options.force = true;
    else if (arg === "--base") options.base = argv[++i];
    else if (arg === "--app") options.app = argv[++i];
    else if (arg === "--script") options.script = argv[++i];
    else if (arg === "--watch") options.watch.push(argv[++i]);
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else if (!options.base) options.base = arg;
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return options;
}

export function resolveAppDir(root, appOption) {
  if (appOption) return normalizeApp(appOption);
  if (existsSync(join(root, "apps", "web", "package.json"))) return "apps/web";
  return ".";
}

export function shouldRunNavigation(paths, { app = ".", extraWatch = [] } = {}) {
  const normalized = normalizeApp(app);
  const patterns =
    normalized === "."
      ? [/^(?:src|app|public)\//, /^[^/]+\.(?:json|mts|mjs|ts|js|cjs)$/, /^pnpm-lock\.yaml$/]
      : [
          new RegExp(`^${escapeRegex(normalized)}/(?:src/|app/|public/|[^/]+\\.(?:json|mts|mjs|ts|js|cjs)$)`),
          /^apps\/api\/(?:package\.json|src\/)/,
          /^packages\/[^/]+\/(?:package\.json|src\/)/,
          /^(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml)$/,
        ];
  for (const pattern of extraWatch) patterns.push(new RegExp(pattern));
  return paths.some((path) => patterns.some((pattern) => pattern.test(path)));
}

function detectBaseRef(root, requestedBase) {
  if (requestedBase) return requestedBase;
  if (run("git", ["rev-parse", "--verify", "--quiet", "origin/develop"], root) !== null) return "origin/develop";
  const remoteHead = run("git", ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], root);
  if (remoteHead) return remoteHead;
  for (const candidate of ["origin/main", "main"]) {
    if (run("git", ["rev-parse", "--verify", "--quiet", candidate], root) !== null) return candidate;
  }
  return null;
}

function changedPaths(root, base) {
  if (!base) return null;
  const mergeBase = run("git", ["merge-base", base, "HEAD"], root);
  if (!mergeBase) return null;
  const tracked = run("git", ["diff", "--name-only", mergeBase, "--"], root);
  const untracked = run("git", ["ls-files", "--others", "--exclude-standard"], root);
  if (tracked === null || untracked === null) return null;
  return [...new Set([...tracked.split("\n"), ...untracked.split("\n")].filter(Boolean))];
}

export function isChromiumExecutablePresent(execPath) {
  if (!execPath) return false;
  if (existsSync(execPath)) return true;
  let current = dirname(execPath);
  while (current !== dirname(current)) {
    const name = basename(current);
    const match = /^chromium-(\d+)$/.exec(name);
    if (match) {
      const shellComplete = join(dirname(current), `chromium_headless_shell-${match[1]}`, "INSTALLATION_COMPLETE");
      return existsSync(shellComplete);
    }
    current = dirname(current);
  }
  return false;
}

function hasChromiumInstalled(appDir) {
  try {
    const req = createRequire(join(appDir, "package.json"));
    const { chromium } = req("playwright");
    return isChromiumExecutablePresent(chromium.executablePath());
  } catch {
    return false;
  }
}

function readPackageScripts(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).scripts ?? {};
  } catch {
    return {};
  }
}

export function resolveScriptCommand(root, appDir, scriptOption) {
  if (scriptOption) return { file: process.execPath, args: [scriptOption] };
  const scripts = readPackageScripts(appDir);
  if (resolve(appDir) !== resolve(root) && scripts["test:navigation"]) {
    return { file: "pnpm", args: ["run", "test:navigation"] };
  }
  const defaultScript = "src/lib/navigation.ts";
  if (existsSync(join(appDir, defaultScript))) return { file: process.execPath, args: [defaultScript] };
  throw new Error(`No navigation test script found in ${appDir}. Pass --script <path> or add src/lib/navigation.ts.`);
}

function requireSuccess(result) {
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

function runStep(file, args, { cwd, env }) {
  requireSuccess(spawnSync(file, args, { cwd, env, stdio: "inherit" }));
}

function reportProblem(file) {
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const count = (word) => lines.filter((line) => line === word).length;
  if (count("started") === 0)
    return "No navigation test ran. Call runNavigationTest from @mapringg/jigo/web/navigation in the script, and keep every @mapringg/jigo pin in the repo on one version.";
  if (count("passed") < count("started"))
    return "A navigation test failed or never finished, although its script exited with 0.";
  return null;
}

function runTest({ file, args }, { cwd, env }) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-navigation-"));
  const report = join(dir, "report");
  let result;
  let problem;
  try {
    result = spawnSync(file, args, { cwd, env: { ...env, JIGO_NAVIGATION_REPORT: report }, stdio: "inherit" });
    problem = reportProblem(report);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  requireSuccess(result);
  if (problem) throw new Error(problem);
}

export function runNavigationCli(
  argv,
  { cwd = process.cwd(), log = (line) => process.stdout.write(`${line}\n`) } = {},
) {
  const options = parseNavigationArgs(argv);
  if (options.help) {
    log("Usage: jigo navigation [base] [--base <ref>] [--app <dir>] [--script <path>] [--watch <regex>] [--force]");
    return { skipped: true };
  }

  const root = run("git", ["rev-parse", "--show-toplevel"], cwd) ?? cwd;
  const app = resolveAppDir(root, options.app);
  const appDir = app === "." ? root : join(root, app);

  if (!options.force) {
    const base = detectBaseRef(root, options.base);
    const paths = changedPaths(root, base);
    if (paths !== null && !shouldRunNavigation(paths, { app, extraWatch: options.watch })) {
      log("Skipping navigation test for unrelated changes");
      return { skipped: true };
    }
  }

  const env = { ...process.env, NAVIGATION_TEST: "1", NEXT_TELEMETRY_DISABLED: "1" };

  if (!hasChromiumInstalled(appDir)) {
    execFileSync("pnpm", ["exec", "playwright", "install", "--only-shell", "chromium"], {
      cwd: appDir,
      env,
      stdio: "inherit",
    });
  }

  runStep("pnpm", ["build"], { cwd: appDir, env });

  runTest(resolveScriptCommand(root, appDir, options.script), { cwd: appDir, env });
  return { skipped: false };
}
