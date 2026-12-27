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

import { Document } from "yaml";

import { toRatchet } from "../core/ratchet-checks.mjs";
import { RATCHET_VERSION, installRatchet } from "../core/ratchet.mjs";
import { CHECKS } from "../ratchet/checks.mjs";
import { HERMETIC_GIT, initRepo } from "./git.mjs";

const jigo = join(import.meta.dirname, "..");
const cli = join(jigo, "bin", "jigo");
const ratchet = await installRatchet();

const VERIFY = ".claude/skills/verify-app/scripts/app.mjs";

function adopter(t, { navigation = 0, verify } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-guardrails-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cached = join(dir, "cache", "mapringg-jigo", `ratchet-${RATCHET_VERSION}`, "ratchet");
  mkdirSync(dirname(cached), { recursive: true });
  symlinkSync(ratchet, cached);
  const tools = join(dir, "tools");
  mkdirSync(tools);
  writeFileSync(
    join(tools, "pnpm"),
    `#!/bin/sh\ncase "$1" in test:navigation) exit ${navigation} ;; test) echo "ℹ tests 0"; exit 0 ;; esac\n`,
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
    `${JSON.stringify({ scripts: { test: "node --test", "test:navigation": "jigo navigation" } })}\n`,
  );
  writeFileSync(join(root, "src", "a.tsx"), "export const a = 1;\n");
  if (verify !== undefined) {
    mkdirSync(join(root, dirname(VERIFY)), { recursive: true });
    writeFileSync(join(root, VERIFY), `#!/bin/sh\nexit ${verify}\n`);
    chmodSync(join(root, VERIFY), 0o755);
  }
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
    writeFileSync(join(root, "src", "a.tsx"), "export const a = 2;\n");
    utimesSync(join(root, "src", "a.tsx"), later, later);
  };
  const run = (command) => spawnSync("sh", ["-c", command], { cwd: root, env, encoding: "utf8" });
  const decision = (command) => {
    const result = hook("PreToolUse", { tool_name: "Bash", tool_input: { command } });
    equal(result.status, 0);
    return result.stdout ? JSON.parse(result.stdout).hookSpecificOutput.permissionDecision : "allow";
  };
  return { root, env, hook, start, run, decision };
}

function codexRun(s, command) {
  const pre = s.hook("PreToolUse", { tool_name: "Bash", tool_use_id: command, tool_input: { command } }, "codex");
  const wrapped = JSON.parse(pre.stdout).hookSpecificOutput.updatedInput.command;
  const ran = s.run(wrapped);
  const post = { tool_name: "Bash", tool_use_id: command, tool_input: { command: wrapped }, tool_response: ran.stdout };
  equal(s.hook("PostToolUse", post, "codex").status, 0);
}

test("a silent passing pnpm test:navigation counts in Codex because Ratchet reads its exit status", (t) => {
  const s = adopter(t);
  s.start("codex");
  codexRun(s, "pnpm test:navigation");
  const stop = s.hook("Stop", { stop_hook_active: false }, "codex");
  equal(stop.status, 0);
  equal(stop.stdout.includes("block"), false, stop.stdout);
});

test("a silent failing pnpm test:navigation still blocks the finish in Codex", (t) => {
  const s = adopter(t, { navigation: 1 });
  s.start("codex");
  codexRun(s, "pnpm test:navigation");
  match(JSON.parse(s.hook("Stop", { stop_hook_active: false }, "codex").stdout).reason, /\[no-untested-navigation\]/);
});

test("silent verify runs count in Codex by their exit status", (t) => {
  for (const [verify, blocked] of [
    [0, false],
    [1, true],
  ]) {
    const s = adopter(t, { verify });
    s.start("codex");
    codexRun(s, "pnpm test:navigation");
    codexRun(s, `${VERIFY} evidence`);
    const stop = s.hook("Stop", { stop_hook_active: false }, "codex");
    equal(stop.status, 0);
    equal(/\[no-unverified-ui\]/.test(stop.stdout), blocked, stop.stdout);
  }
});

test("a piped check runs, but a run whose exit status the pipe hides does not count", (t) => {
  const s = adopter(t, { navigation: 1 });
  s.start();
  const command = "pnpm test:navigation 2>&1 | tail -5";
  equal(s.decision(command), "allow");
  const ran = s.run(command);
  const post = { tool_name: "Bash", tool_input: { command }, tool_response: { stdout: ran.stdout, stderr: "" } };
  equal(s.hook("PostToolUse", post).status, 0);
  const stop = s.hook("Stop", { stop_hook_active: false });
  equal(stop.status, 2);
  match(stop.stderr, /\[no-untested-navigation\][^\n]*piped/);
});

test("each finish rule names its own command in the fix when one line ran both checks", (t) => {
  const s = adopter(t, { verify: 1 });
  s.start();
  const command = `pnpm test:navigation && ${VERIFY} evidence`;
  const failed = { tool_name: "Bash", tool_input: { command }, error: "Exit code 1" };
  equal(s.hook("PostToolUseFailure", failed).status, 0);
  const stop = s.hook("Stop", { stop_hook_active: false });
  equal(stop.status, 2);
  const found = stop.stderr.split(/^\d+\. /m).slice(1);
  const navigation = found.find((text) => text.startsWith("[no-untested-navigation]"));
  const verify = found.find((text) => text.startsWith("[no-unverified-ui]"));
  match(navigation, /Fix:[^\n]*`pnpm test:navigation`/);
  match(verify, /Fix:[^\n]*`\.claude\/skills\/verify-app\/scripts\/app\.mjs/);
  equal(/Fix:[^\n]*`pnpm test:navigation`/.test(verify), false, verify);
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

const ci = join(jigo, "core", "cli", "ratchet-ci.mjs");

function reviewed(t, checks, s = adopter(t)) {
  const git = (...args) => execFileSync("git", args, { cwd: s.root, env: s.env, encoding: "utf8" });
  const commit = (message) => git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", message);
  mkdirSync(join(s.root, ".ratchet"), { recursive: true });
  writeFileSync(join(s.root, ".ratchet", "checks.yaml"), checks);
  git("add", "-f", ".ratchet/checks.yaml");
  commit("track the checks");
  const base = git("rev-parse", "HEAD").trim();
  const check = () => spawnSync("node", [ci, ratchet, base], { cwd: s.root, env: s.env, encoding: "utf8" });
  return { ...s, git, commit, check };
}

const OLD = readFileSync(join(import.meta.dirname, "fixtures", "retired-checks.yaml"), "utf8");

test("the Ratchet CI check accepts the checks jigo retired once jigo rules deletes them", (t) => {
  const s = reviewed(t, OLD);
  writeFileSync(join(s.root, "pnpm-workspace.yaml"), "catalog:\n  react: 19.0.0\n");
  equal(spawnSync(cli, ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).stderr, "");
  const text = readFileSync(join(s.root, ".ratchet", "checks.yaml"), "utf8");
  equal(/id: (?:lint-before-done|no-force-push|agent-doc-budget|catalog-versions)\b/.test(text), false, text);
  match(text, /id: no-oversized-agent-docs/);
  s.git("add", "pnpm-workspace.yaml");
  s.commit("upgrade jigo");
  const result = s.check();
  equal(result.status, 0, result.stdout + result.stderr);
  match(result.stdout, /jigo: accepted the deletion of lint-before-done; CI runs lint/);
  match(result.stdout, /jigo: accepted the deletion of catalog-versions; jigo renamed it to no-uncataloged-versions/);
});

test("the Ratchet CI check still fails a check deleted that jigo did not retire", (t) => {
  const s = reviewed(t, OLD);
  writeFileSync(join(s.root, ".ratchet", "checks.yaml"), OLD.replace(/\n {2}- id: no-todo\n[\s\S]*$/, "\n"));
  s.commit("drop the todo check");
  const result = s.check();
  equal(result.status, 1, result.stdout + result.stderr);
  match(result.stdout + result.stderr, /no-todo[\s\S]*rule deleted without a recorded reason/);
});

test("the Ratchet CI check flags only the repo's own deletions when they ride along with retired ones", (t) => {
  const fixture = (name) => readFileSync(join(import.meta.dirname, "fixtures", "mixed-deletions", name), "utf8");
  const s = reviewed(t, fixture("before.yaml"));
  writeFileSync(join(s.root, ".ratchet", "checks.yaml"), fixture("after.yaml"));
  s.commit("upgrade jigo and drop the repo rules");
  const result = s.check();
  equal(result.status, 1, result.stdout + result.stderr);
  const flagged = [...result.stdout.matchAll(/no-weaken: (\S+) rule deleted/g)].map((m) => m[1]);
  equal(flagged.join(" "), "no-console-log no-shell-scripts no-skip-hooks", result.stdout);
  const accepted = [...result.stdout.matchAll(/jigo: accepted the deletion of (\S+);/g)].map((m) => m[1]);
  equal(accepted.length, 10, result.stdout);
  match(result.stdout, /jigo: accepted the deletion of no-force-push; jigo no longer gates Git commands/);
  match(
    result.stdout,
    /jigo: accepted the deletion of navigation-before-done; jigo renamed it to no-untested-navigation/,
  );
  match(result.stdout, /jigo: 3 undeclared weakenings left/);
});

test("a rule that stops applying passes CI kept or retired by a person, but not deleted by hand", (t) => {
  const s = adopter(t, { navigation: 0 });
  const path = join(s.root, ".ratchet", "checks.yaml");
  const install = () => equal(spawnSync(cli, ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).status, 0);
  install();
  const { git, commit, check } = reviewed(t, readFileSync(path, "utf8"), s);
  const passes = (stdout) => {
    install();
    equal(git("status", "--porcelain", "--untracked-files=no"), "");
    const result = check();
    equal(result.status, 0, result.stdout + result.stderr);
    match(result.stdout, stdout);
  };
  writeFileSync(join(s.root, "package.json"), "{}\n");
  install();
  commit("drop the navigation tests");
  passes(/0 undeclared weakenings/);
  const demote = ["demote", "no-untested-navigation", "--reason", "The app has no navigation tests"];
  equal(s.decision(`ratchet ${demote.join(" ")}`), "deny");
  equal(spawnSync(ratchet, demote, { cwd: s.root, env: s.env, encoding: "utf8" }).status, 0);
  commit("retire the navigation rule");
  passes(/no-untested-navigation level lowered enforce -> \w+ \(declared with a reason/);
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replace(/ {2}- id: no-untested-navigation\n[\s\S]*?(?=\n {2}- id: |$)/, ""));
  commit("delete the navigation rule");
  install();
  equal(git("status", "--porcelain", "--untracked-files=no"), "");
  const deleted = check();
  equal(deleted.status, 1, deleted.stdout + deleted.stderr);
  match(deleted.stdout, /no-untested-navigation rule deleted without a recorded reason/);
});

test("the Ratchet CI check passes once a repo deletes .ratchet/", (t) => {
  const s = reviewed(t, OLD);
  s.git("rm", "-rq", ".ratchet");
  s.commit("drop Ratchet");
  const result = s.check();
  equal(result.status, 0, result.stdout + result.stderr);
  match(result.stdout, /no \.ratchet\/checks\.yaml/);
});

test("the checks jigo ships pass their own fixtures", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-shipped-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root], { env: { ...process.env, ...HERMETIC_GIT } });
  mkdirSync(join(root, ".ratchet"));
  writeFileSync(
    join(root, ".ratchet", "checks.yaml"),
    new Document({ ratchet: 1, checks: CHECKS.map(toRatchet) }).toString({ lineWidth: 0 }),
  );
  const result = spawnSync(ratchet, ["test"], { cwd: root, encoding: "utf8" });
  equal(result.status, 0, result.stdout + result.stderr);
  match(result.stdout, / 0 failed /);
});

test("the checks jigo fits to a repo with only a shell verify script pass their fixtures", (t) => {
  const s = adopter(t);
  const seed = join(s.root, ".claude", "skills", "verify-shop", "scripts", "seed.sh");
  mkdirSync(dirname(seed), { recursive: true });
  writeFileSync(seed, "#!/bin/sh\n");
  equal(spawnSync(cli, ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).status, 0);
  match(
    readFileSync(join(s.root, ".ratchet", "checks.yaml"), "utf8"),
    /sh \.claude\/skills\/verify-shop\/scripts\/seed\.sh up/,
  );
  const result = spawnSync(ratchet, ["test"], { cwd: s.root, env: s.env, encoding: "utf8" });
  equal(result.status, 0, result.stdout + result.stderr);
  match(result.stdout, /ok +no-unverified-ui/);
});
