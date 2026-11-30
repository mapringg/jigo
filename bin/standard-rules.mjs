#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";

const EXCLUDE = "/.claude/rules/standard-*.md";
const standard = dirname(import.meta.dirname);
const source = join(standard, ".claude", "rules");

function run(file, args, cwd) {
  try {
    return execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function hasChecks(root) {
  try {
    const { scripts = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return Boolean(scripts.lint && scripts.test);
  } catch {
    return false;
  }
}

function exclude(root) {
  const common = run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  if (!common) return;
  const path = join(common, "info", "exclude");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (text.split("\n").includes(EXCLUDE)) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${text && !text.endsWith("\n") ? "\n" : ""}${EXCLUDE}\n`);
}

const root = run("git", ["rev-parse", "--show-toplevel"], process.cwd());
if (root && run("ratchet", ["--version"], root) !== null) {
  if (realpathSync(root) !== realpathSync(standard)) {
    const rules = join(root, ".claude", "rules");
    mkdirSync(rules, { recursive: true });
    copyFileSync(join(source, "workflow.md"), join(rules, "standard-workflow.md"));
    const checks = join(rules, "standard-checks.md");
    if (hasChecks(root)) copyFileSync(join(source, "checks.md"), checks);
    else rmSync(checks, { force: true });
    exclude(root);
  }
  run("ratchet", ["sync", "--harness", "claude,codex"], root);
}
