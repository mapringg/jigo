import { equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { RATCHET_VERSION, installRatchet } from "../core/ratchet.mjs";
import { HERMETIC_GIT, initRepo } from "./git.mjs";

const jigo = join(import.meta.dirname, "..");
const cli = join(jigo, "bin", "jigo");
const ratchet = await installRatchet();

function adopter(t, { lint = 0, test = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-guardrails-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cached = join(dir, "cache", "mapringg-jigo", `ratchet-${RATCHET_VERSION}`, "ratchet");
  mkdirSync(dirname(cached), { recursive: true });
  symlinkSync(ratchet, cached);
  const tools = join(dir, "tools");
  mkdirSync(tools);
  writeFileSync(
    join(tools, "pnpm"),
    `#!/bin/sh\ncase "$1" in lint) exit ${lint} ;; test) echo "ℹ tests 0"; exit ${test} ;; esac\n`,
  );
  chmodSync(join(tools, "pnpm"), 0o755);
  const env = {
    HOME: dir,
    XDG_CACHE_HOME: join(dir, "cache"),
    PATH: [tools, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
    ...HERMETIC_GIT,
  };
  const root = join(dir, "repo");
  mkdirSync(join(root, "src"), { recursive: true });
  const git = (...args) => execFileSync("git", args, { cwd: root, env, encoding: "utf8" });
  initRepo(root, ["-b", "main"], env);
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify({ scripts: { lint: "oxlint", test: "node --test" } })}\n`,
  );
  writeFileSync(join(root, "src", "a.ts"), "export const a = 1;\n");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "init");
  const hook = (event, payload, harness) =>
    spawnSync(cli, ["ratchet", event, ...(harness ? ["--harness", harness] : [])], {
      cwd: root,
      env,
      input: JSON.stringify({ session_id: "s1", cwd: root, hook_event_name: event, ...payload }),
      encoding: "utf8",
    });
  const start = (harness) => {
    equal(hook("SessionStart", { source: "startup" }, harness).status, 0);
    const later = new Date(Date.now() + 5_000);
    writeFileSync(join(root, "src", "a.ts"), "export const a = 2;\n");
    utimesSync(join(root, "src", "a.ts"), later, later);
  };
  const run = (command) => spawnSync("sh", ["-c", command], { cwd: root, env, encoding: "utf8" });
  return { root, env, hook, start, run };
}

function codexRun(s, command) {
  const pre = s.hook("PreToolUse", { tool_name: "Bash", tool_use_id: command, tool_input: { command } }, "codex");
  const wrapped = JSON.parse(pre.stdout).hookSpecificOutput.updatedInput.command;
  const ran = s.run(wrapped);
  const post = { tool_name: "Bash", tool_use_id: command, tool_input: { command: wrapped }, tool_response: ran.stdout };
  equal(s.hook("PostToolUse", post, "codex").status, 0);
}

test("a silent passing pnpm lint counts in Codex because Ratchet reads its exit status", (t) => {
  const s = adopter(t);
  s.start("codex");
  codexRun(s, "pnpm lint");
  codexRun(s, "pnpm test");
  const stop = s.hook("Stop", { stop_hook_active: false }, "codex");
  equal(stop.status, 0);
  equal(stop.stdout.includes("block"), false, stop.stdout);
});

test("a silent failing pnpm lint still blocks the finish in Codex", (t) => {
  const s = adopter(t, { lint: 1 });
  s.start("codex");
  codexRun(s, "pnpm lint");
  codexRun(s, "pnpm test");
  match(JSON.parse(s.hook("Stop", { stop_hook_active: false }, "codex").stdout).reason, /\[lint-before-done\]/);
});

test("a pipe that hides the exit status of a check is denied before it runs", (t) => {
  const s = adopter(t);
  const decision = (command) => {
    const result = s.hook("PreToolUse", { tool_name: "Bash", tool_input: { command } });
    equal(result.status, 0);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : "allow";
  };
  equal(decision("pnpm lint 2>&1 | tail -20"), "deny");
  equal(decision("pnpm lint && pnpm test | cat"), "deny");
  equal(decision("set -o pipefail; pnpm lint 2>&1 | tail -20"), "allow");
  equal(decision("git log --oneline | head -5"), "allow");
  equal(decision("pnpm lint"), "allow");
});

test("each finish rule names its own command in the fix when one line ran both checks", (t) => {
  const s = adopter(t);
  s.start();
  const failed = { tool_name: "Bash", tool_input: { command: "pnpm lint && pnpm test" }, error: "Exit code 1" };
  equal(s.hook("PostToolUseFailure", failed).status, 0);
  const stop = s.hook("Stop", { stop_hook_active: false });
  equal(stop.status, 2);
  const [, lint, test] = stop.stderr.split(/^\d+\. /m);
  match(lint, /^\[lint-before-done\][\s\S]*Fix:[^\n]*`pnpm lint`/);
  match(test, /^\[test-before-done\][\s\S]*Fix:[^\n]*`pnpm test`/);
  equal(/Fix:[^\n]*`pnpm lint`/.test(test), false, test);
});

test("the skills jigo installs pass ratchet lint --strict and the budget while git ignores them", (t) => {
  const s = adopter(t);
  s.start();
  equal(s.run("git status --porcelain --ignored .claude").stdout, "!! .claude/\n");
  const lint = spawnSync(ratchet, ["lint", "--strict"], { cwd: s.root, env: s.env, encoding: "utf8" });
  equal(lint.status, 0, lint.stdout + lint.stderr);
  match(lint.stdout, /0 unchecked claims, 0 stale references/);
  const budget = spawnSync(cli, ["budget"], { cwd: s.root, env: s.env, encoding: "utf8" });
  equal(budget.status, 0, budget.stderr);
});

function reviewed(t) {
  const s = adopter(t);
  const git = (...args) => execFileSync("git", args, { cwd: s.root, env: s.env, encoding: "utf8" });
  const commit = (message) => git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", message);
  equal(spawnSync(cli, ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).status, 0);
  git("add", "-f", ".ratchet/checks.yaml");
  commit("track the checks");
  const base = git("rev-parse", "HEAD").trim();
  const check = () =>
    spawnSync(ratchet, ["check", "--ci", "--base", base], { cwd: s.root, env: s.env, encoding: "utf8" });
  return { ...s, git, commit, check };
}

test("Ratchet's no-weaken check in CI accepts the checks jigo.skipChecks skips with a reason", (t) => {
  const s = reviewed(t);
  writeFileSync(
    join(s.root, "package.json"),
    `${JSON.stringify({
      scripts: { lint: "oxlint", test: "node --test" },
      jigo: { skipChecks: { "lint-before-done": "CI runs pnpm lint.", "test-before-done": "CI runs pnpm test." } },
    })}\n`,
  );
  equal(spawnSync(cli, ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).status, 0);
  match(
    s.git("diff", ".ratchet/checks.yaml"),
    /\+ {4}reason: "Skipped in package\.json jigo\.skipChecks: CI runs pnpm lint\."/,
  );
  s.commit("skip the checks CI runs");
  const result = s.check();
  equal(result.status, 0, result.stdout + result.stderr);
  match(result.stdout, /lint-before-done level lowered enforce -> shadow \(declared with a reason/);
  match(result.stdout, /0 undeclared weakenings/);
  s.start();
  const stop = s.hook("Stop", { stop_hook_active: false });
  equal(stop.status, 0, stop.stderr);
});

test("Ratchet's no-weaken check in CI still fails a check deleted without a reason", (t) => {
  const s = reviewed(t);
  const path = join(s.root, ".ratchet", "checks.yaml");
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace(/ {2}- id: lint-before-done\n[\s\S]*?\n\n/, ""));
  s.commit("drop the lint check");
  const result = s.check();
  equal(result.status, 1, result.stdout + result.stderr);
  match(result.stdout + result.stderr, /lint-before-done[\s\S]*rule deleted without a recorded reason/);
});

test("a pipe is denied only for the checks that are not skipped", (t) => {
  const s = adopter(t);
  writeFileSync(
    join(s.root, "package.json"),
    `${JSON.stringify({
      scripts: { lint: "oxlint", test: "node --test" },
      jigo: { skipChecks: { "lint-before-done": "CI runs pnpm lint." } },
    })}\n`,
  );
  equal(spawnSync(cli, ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).status, 0);
  const decision = (command) => {
    const result = s.hook("PreToolUse", { tool_name: "Bash", tool_input: { command } });
    equal(result.status, 0);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : "allow";
  };
  equal(decision("pnpm lint 2>&1 | tail -20"), "allow");
  equal(decision("pnpm test 2>&1 | tail -20"), "deny");
});
