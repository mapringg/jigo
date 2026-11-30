import { deepEqual, equal } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const standard = join(import.meta.dirname, "..");
const rulesBin = join(standard, "bin", "standard-rules.mjs");
const hookBin = join(standard, "bin", "standard-ratchet");
const { version } = JSON.parse(readFileSync(join(standard, "ratchet", "release.json"), "utf8"));
const rules = (root) => join(root, ".claude", "rules");

function sandbox(t, { ratchet = true, scripts = { lint: "oxlint", test: "node --test" } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "standard-rules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, "ratchet.log");
  if (ratchet) {
    const cached = join(dir, "cache", "mapringg-standard", `ratchet-${version}`, "ratchet");
    mkdirSync(dirname(cached), { recursive: true });
    writeFileSync(
      cached,
      `#!/bin/sh\n[ "$1" = --version ] && echo "ratchet ${version}" && exit 0\necho "$*" >> ${JSON.stringify(log)}\ncat >> ${JSON.stringify(log)}\n`,
    );
    chmodSync(cached, 0o755);
  }
  const env = {
    HOME: dir,
    XDG_CACHE_HOME: join(dir, "cache"),
    PATH: [dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
    GIT_CONFIG_NOSYSTEM: "1",
  };
  const root = join(dir, "repo");
  mkdirSync(root);
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: root, env });
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ scripts })}\n`);
  return {
    root,
    env,
    log: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
    rules: (cwd = root, extra = {}) =>
      spawnSync(process.execPath, [rulesBin], { cwd, env: { ...env, ...extra }, encoding: "utf8" }),
    hook: (event, input = "{}") => spawnSync(hookBin, [event], { cwd: root, env, input, encoding: "utf8" }),
  };
}

test("standard-rules copies the shared guardrails once and hides them from git", (t) => {
  const s = sandbox(t);
  equal(s.rules().stderr, "");
  equal(
    readFileSync(join(rules(s.root), "standard-workflow.md"), "utf8"),
    readFileSync(join(standard, ".claude/rules/workflow.md"), "utf8"),
  );
  equal(existsSync(join(rules(s.root), "standard-checks.md")), true);
  s.rules();
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").match(/standard-\*\.md/g).length, 1);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
});

test("standard-rules leaves out the check rules when the repo has no lint and test scripts", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint" } });
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "standard-checks.md"), "old\n");
  s.rules();
  equal(existsSync(join(rules(s.root), "standard-workflow.md")), true);
  equal(existsSync(join(rules(s.root), "standard-checks.md")), false);
});

test("standard-rules does nothing in CI or inside Standard itself", (t) => {
  const s = sandbox(t);
  equal(s.rules(s.root, { CI: "true" }).status, 0);
  equal(existsSync(rules(s.root)), false);
  equal(s.rules(standard).status, 0);
  equal(existsSync(join(standard, ".claude/rules/standard-workflow.md")), false);
});

test("standard-rules never fails the install when it cannot write the rules", (t) => {
  const s = sandbox(t);
  writeFileSync(join(s.root, ".claude"), "not a directory\n");
  const result = s.rules();
  equal(result.status, 0);
  equal(result.stderr.startsWith("standard-rules: could not copy the agent guardrails"), true);
});

test("standard-ratchet passes the hook to the pinned binary and refreshes rules at session start", (t) => {
  const s = sandbox(t);
  equal(s.hook("SessionStart", '{"a":1}').status, 0);
  equal(existsSync(join(rules(s.root), "standard-workflow.md")), true);
  equal(s.hook("PreToolUse", '{"b":2}').status, 0);
  equal(s.log(), 'hook SessionStart\n{"a":1}hook PreToolUse\n{"b":2}');
});

test("standard-ratchet fails open with a message when Ratchet is missing", (t) => {
  const s = sandbox(t, { ratchet: false });
  const start = s.hook("SessionStart");
  equal(start.status, 0);
  equal(JSON.parse(start.stdout).systemMessage.includes("guardrails are off"), true);
  deepEqual([s.hook("PreToolUse").status, s.hook("PreToolUse").stdout], [0, ""]);
});
