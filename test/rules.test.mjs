import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const jigo = join(import.meta.dirname, "..");
const cli = join(jigo, "bin", "jigo");
const { version } = JSON.parse(readFileSync(join(jigo, "ratchet", "release.json"), "utf8"));
const rules = (root) => join(root, ".claude", "rules");

function sandbox(t, { ratchet = true, scripts = { lint: "oxlint", test: "node --test" } } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-rules-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = join(dir, "ratchet.log");
  if (ratchet) {
    const cached = join(dir, "cache", "mapringg-jigo", `ratchet-${version}`, "ratchet");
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
    rules: (cwd = root, extra = {}) => spawnSync(cli, ["rules"], { cwd, env: { ...env, ...extra }, encoding: "utf8" }),
    hook: (event, input = "{}") => spawnSync(cli, ["ratchet", event], { cwd: root, env, input, encoding: "utf8" }),
  };
}

test("jigo rules copies the shared guardrails once and hides them from git", (t) => {
  const s = sandbox(t);
  equal(s.rules().stderr, "");
  equal(
    readFileSync(join(rules(s.root), "jigo-workflow.md"), "utf8"),
    readFileSync(join(jigo, ".claude/rules/workflow.md"), "utf8"),
  );
  equal(existsSync(join(rules(s.root), "jigo-checks.md")), true);
  s.rules();
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").match(/jigo-\*\.md/g).length, 1);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
});

test("jigo rules leaves out the check rules when the repo has no lint and test scripts", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint" } });
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "jigo-checks.md"), "old\n");
  s.rules();
  equal(existsSync(join(rules(s.root), "jigo-workflow.md")), true);
  equal(existsSync(join(rules(s.root), "jigo-checks.md")), false);
});

test("jigo rules does nothing in CI or inside jigo itself", (t) => {
  const s = sandbox(t);
  equal(s.rules(s.root, { CI: "true" }).status, 0);
  equal(existsSync(rules(s.root)), false);
  equal(s.rules(jigo).status, 0);
  equal(existsSync(join(jigo, ".claude/rules/jigo-workflow.md")), false);
});

test("jigo rules never fails the install when it cannot write the rules", (t) => {
  const s = sandbox(t);
  writeFileSync(join(s.root, ".claude"), "not a directory\n");
  const result = s.rules();
  equal(result.status, 0);
  equal(result.stderr.startsWith("jigo rules: could not copy the agent guardrails"), true);
});

test("jigo ratchet passes the hook to the pinned binary and refreshes rules at session start", (t) => {
  const s = sandbox(t);
  equal(s.hook("SessionStart", '{"a":1}').status, 0);
  equal(existsSync(join(rules(s.root), "jigo-workflow.md")), true);
  equal(s.hook("PreToolUse", '{"b":2}').status, 0);
  equal(s.log(), 'hook SessionStart\n{"a":1}hook PreToolUse\n{"b":2}');
});

test("jigo ratchet fails open with a message when Ratchet is missing", (t) => {
  const s = sandbox(t, { ratchet: false });
  const start = s.hook("SessionStart");
  equal(start.status, 0);
  equal(JSON.parse(start.stdout).systemMessage.includes("guardrails are off"), true);
  deepEqual([s.hook("PreToolUse").status, s.hook("PreToolUse").stdout], [0, ""]);
});

test("jigo ratchet restores missing or stale rule copies on any hook", (t) => {
  const s = sandbox(t);
  const source = readFileSync(join(jigo, ".claude/rules/workflow.md"), "utf8");
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "jigo-workflow.md"), "from an older jigo\n");
  equal(s.hook("PreToolUse").status, 0);
  equal(readFileSync(join(rules(s.root), "jigo-workflow.md"), "utf8"), source);
  rmSync(rules(s.root), { recursive: true });
  equal(s.hook("Stop").status, 0);
  equal(readFileSync(join(rules(s.root), "jigo-workflow.md"), "utf8"), source);
  equal(existsSync(join(rules(s.root), "jigo-checks.md")), true);
  writeFileSync(join(s.root, "package.json"), "{}\n");
  s.hook("PostToolUse");
  equal(existsSync(join(rules(s.root), "jigo-checks.md")), false);
});

function push(s, command, cwd = s.root) {
  const result = s.hook("PreToolUse", JSON.stringify({ cwd, tool_name: "Bash", tool_input: { command } }));
  equal(result.status, 0);
  return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : "ratchet";
}

test("jigo ratchet denies a bare git push from the default branch", (t) => {
  const s = sandbox(t);
  const git = (...args) => execFileSync("git", args, { cwd: s.root, env: s.env });
  for (const command of [
    "git push",
    "git push -u origin",
    "git push origin",
    "git push origin HEAD",
    "pnpm test && git push",
    `git -C ${s.root} push`,
  ])
    equal(push(s, command), "deny", command);
  match(
    JSON.parse(s.hook("PreToolUse", JSON.stringify({ cwd: s.root, tool_input: { command: "git push" } })).stdout)
      .hookSpecificOutput.permissionDecisionReason,
    /^ratchet: blocked `git push`\n  rule   no-push-default-branch/,
  );
  for (const command of ["git push origin sam/fix", "git push --tags", "git status", "echo git push"])
    equal(push(s, command), "ratchet", command);
  equal(push(s, "git push", join(s.root, "..")), "ratchet");
  git("switch", "-q", "-c", "sam/fix");
  equal(push(s, "git push -u origin"), "ratchet");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
  git("switch", "-q", "-c", "trunk");
  equal(push(s, "git push"), "deny");
  git("switch", "-q", "-c", "develop");
  equal(push(s, "git push"), "ratchet");
  equal(s.hook("PreToolUse", "not json, git push").status, 0);
  match(s.log(), /hook PreToolUse\nnot json, git push$/);
});

test("jigo ratchet replaces rule copies left by the old package name", (t) => {
  const s = sandbox(t);
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "standard-workflow.md"), "old\n");
  writeFileSync(join(rules(s.root), "standard-checks.md"), "old\n");
  equal(s.hook("SessionStart").status, 0);
  deepEqual(readdirSync(rules(s.root)).sort(), ["jigo-checks.md", "jigo-workflow.md"]);
});

test("the old command names still point at working entry points", () => {
  const { bin } = JSON.parse(readFileSync(join(jigo, "package.json"), "utf8"));
  for (const name of [
    "jigo",
    "check-pr",
    "create-mapringg-repo",
    "standard-ratchet",
    "standard-rules",
    "upload-evidence",
  ])
    equal(existsSync(join(jigo, bin[name])), true, name);
});

test("jigo prints usage for an unknown command", () => {
  const result = spawnSync(cli, ["nope"], { encoding: "utf8" });
  equal(result.status, 1);
  match(result.stderr, /Usage: jigo <command>/);
});
