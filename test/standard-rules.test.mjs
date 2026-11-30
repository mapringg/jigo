import { deepEqual, equal } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const standard = join(import.meta.dirname, "..");
const bin = join(standard, "bin", "standard-rules.mjs");
const rules = (root) => join(root, ".claude", "rules");

function sandbox(t, { ratchet = true, scripts = { lint: "oxlint", test: "node --test" } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "standard-rules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const tools = join(dir, "tools");
  mkdirSync(tools);
  const log = join(dir, "ratchet.log");
  if (ratchet) {
    writeFileSync(
      join(tools, "ratchet"),
      `#!/bin/sh\n[ "$1" = sync ] && echo "$PWD $*" >> ${JSON.stringify(log)}\nexit 0\n`,
    );
    chmodSync(join(tools, "ratchet"), 0o755);
  }
  const env = {
    HOME: dir,
    PATH: [tools, dirname(process.execPath), "/usr/bin", "/bin"].join(":"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };
  const root = join(dir, "repo");
  mkdirSync(root);
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  git(root, "init", "-q", "-b", "main");
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ scripts })}\n`);
  const run = (cwd) => execFileSync(process.execPath, [bin], { cwd, env, encoding: "utf8" });
  const calls = () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []);
  return { dir, root, env, git, run, calls };
}

test("standard-rules copies the shared guardrails, hides them from git and syncs Ratchet", (t) => {
  const s = sandbox(t);
  equal(s.run(join(s.root)), "");
  equal(
    readFileSync(join(rules(s.root), "standard-workflow.md"), "utf8"),
    readFileSync(join(standard, ".claude/rules/workflow.md"), "utf8"),
  );
  equal(
    readFileSync(join(rules(s.root), "standard-checks.md"), "utf8"),
    readFileSync(join(standard, ".claude/rules/checks.md"), "utf8"),
  );
  equal(s.git(s.root, "status", "--porcelain"), "?? package.json");
  s.run(s.root);
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").match(/standard-\*\.md/g).length, 1);
  deepEqual(s.calls(), [`${s.root} sync --harness claude,codex`, `${s.root} sync --harness claude,codex`]);
});

test("standard-rules leaves out the check rules when the repo has no lint and test scripts", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint" } });
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "standard-checks.md"), "old\n");
  s.run(s.root);
  equal(existsSync(join(rules(s.root), "standard-workflow.md")), true);
  equal(existsSync(join(rules(s.root), "standard-checks.md")), false);
});

test("standard-rules does nothing without Ratchet", (t) => {
  const s = sandbox(t, { ratchet: false });
  equal(s.run(s.root), "");
  equal(existsSync(rules(s.root)), false);
});

test("standard-rules only syncs inside Standard itself", (t) => {
  const s = sandbox(t);
  const before = s.calls().length;
  execFileSync(process.execPath, [bin], { cwd: standard, env: s.env });
  equal(s.calls().length, before + 1);
  equal(existsSync(join(standard, ".claude/rules/standard-workflow.md")), false);
});
