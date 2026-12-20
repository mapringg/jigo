import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { HERMETIC_GIT, initRepo } from "./git.mjs";

const jigo = join(import.meta.dirname, "..");
const cli = join(jigo, "bin", "jigo");
const { version } = JSON.parse(readFileSync(join(jigo, "ratchet", "release.json"), "utf8"));
const rules = (root) => join(root, ".claude", "rules");
const checks = (root) => join(root, ".ratchet", "checks.yaml");
const ids = (text) => [...text.matchAll(/^ {2}- id: (\S+)$/gm)].map((match) => match[1]);
const WORKFLOW = [
  "no-force-push",
  "no-push-default-branch",
  "no-merge-into-branch",
  "branch-name",
  "no-ratchet-override",
  "agent-doc-budget",
];
const CHECKS = ["lint-before-done", "test-before-done"];
const SKILLS = readdirSync(join(jigo, "vendor", "pstack", "skills"));
const DEFAULT_SKILLS = ["create-verification-skill", "maintain-verification-skill"];

function formatsClean(path) {
  const text = readFileSync(path, "utf8");
  const oxfmt = join(jigo, "node_modules", ".bin", "oxfmt");
  const config = join(jigo, "typescript", "oxfmt.json");
  const args = ["-c", config, "--stdin-filepath", ".ratchet/checks.yaml"];
  equal(execFileSync(oxfmt, args, { input: text, encoding: "utf8" }), text);
}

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
    ...HERMETIC_GIT,
  };
  const root = join(dir, "repo");
  mkdirSync(root);
  initRepo(root, ["-b", "main"], env);
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ scripts })}\n`);
  return {
    root,
    env,
    log: () => (existsSync(log) ? readFileSync(log, "utf8") : ""),
    rules: (cwd = root, extra = {}) => spawnSync(cli, ["rules"], { cwd, env: { ...env, ...extra }, encoding: "utf8" }),
    hook: (event, input = "{}") => spawnSync(cli, ["ratchet", event], { cwd: root, env, input, encoding: "utf8" }),
  };
}

test("jigo rules writes the shipped guardrails once and hides them from git", (t) => {
  const s = sandbox(t);
  equal(s.rules().stderr, "");
  const text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), [...WORKFLOW, ...CHECKS]);
  equal(text.includes("pack:jigo-own"), false);
  s.rules();
  equal(readFileSync(checks(s.root), "utf8"), text);
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").match(/\.ratchet\/checks\.yaml/g).length, 1);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
  formatsClean(checks(s.root));
});

test("jigo rules leaves out the check rules when the repo has no lint and test scripts", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint" } });
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), WORKFLOW);
});

test("jigo rules ships the navigation guardrail only when test:navigation is configured", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint", test: "node --test", "test:navigation": "jigo navigation" } });
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...WORKFLOW, ...CHECKS, "navigation-before-done"]);
  formatsClean(checks(s.root));
  writeFileSync(
    join(s.root, "package.json"),
    `${JSON.stringify({ scripts: { lint: "oxlint", test: "node --test" } })}\n`,
  );
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...WORKFLOW, ...CHECKS]);
});

test("jigo rules removes legacy rule copies and their exclude line", (t) => {
  const s = sandbox(t);
  mkdirSync(rules(s.root), { recursive: true });
  for (const name of ["jigo-workflow.md", "jigo-checks.md", "standard-workflow.md", "standard-checks.md"])
    writeFileSync(join(rules(s.root), name), "old\n");
  writeFileSync(join(s.root, ".git", "info", "exclude"), "# keep\n/.claude/rules/jigo-*.md\n");
  s.rules();
  equal(existsSync(rules(s.root)), false);
  match(
    readFileSync(join(s.root, ".git", "info", "exclude"), "utf8"),
    /^# keep\n\/\.ratchet\/checks\.yaml\n\/\.claude\/skills\//,
  );
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "team.md"), "kept\n");
  writeFileSync(join(rules(s.root), "jigo-checks.md"), "old\n");
  s.rules();
  deepEqual(readdirSync(rules(s.root)), ["team.md"]);
});

test("jigo rules appends its rules to a repo's own checks.yaml and keeps the repo's", (t) => {
  const s = sandbox(t);
  mkdirSync(dirname(checks(s.root)), { recursive: true });
  const own =
    "ratchet: 1\n# Repo rules.\nchecks:\n" +
    '  - id: branch-name\n    kind: action\n    from: { source: AGENTS.md, quote: "Name branches." }\n' +
    '    level: shadow\n    match: { program: [git], subcommand: [checkout] }\n    message: "Mine."\n' +
    '  - id: no-force-push\n    kind: action\n    from: { source: "pack:jigo-workflow", quote: "Old." }\n' +
    '    level: enforce\n    match: { program: [git] }\n    message: "Old."\n';
  writeFileSync(checks(s.root), own);
  writeFileSync(join(s.root, ".git", "info", "exclude"), "/.ratchet/checks.yaml\n");
  s.rules();
  const text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), ["branch-name", ...WORKFLOW.filter((id) => id !== "branch-name"), ...CHECKS]);
  match(text, /# Repo rules\.\n/);
  match(text, /message: "Mine\."/);
  equal(text.includes('quote: "Old."'), false);
  formatsClean(checks(s.root));
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").includes(".ratchet"), false);
  s.rules();
  equal(readFileSync(checks(s.root), "utf8"), text);
  const generated = checks(s.root);
  writeFileSync(generated, `# Written by jigo rules from @mapringg/jigo; local edits are overwritten.\n${own}`);
  execFileSync("git", ["add", "-f", ".ratchet/checks.yaml"], { cwd: s.root });
  s.rules();
  match(readFileSync(generated, "utf8"), /message: "Mine\."/);
});

const skipping = (s, skipChecks) =>
  writeFileSync(
    join(s.root, "package.json"),
    `${JSON.stringify({ scripts: { lint: "oxlint", test: "node --test" }, jigo: { skipChecks } })}\n`,
  );

const entry = (text, id) => parse(text).checks.find((check) => check.id === id);

test("jigo rules shadows the check rules package.json skips, with the reason", (t) => {
  const s = sandbox(t);
  skipping(s, { "lint-before-done": " CI runs pnpm lint on every PR. " });
  equal(s.rules().stderr, "");
  let text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), [...WORKFLOW, ...CHECKS]);
  equal(entry(text, "lint-before-done").level, "shadow");
  equal(
    entry(text, "lint-before-done").reason,
    "Skipped in package.json jigo.skipChecks: CI runs pnpm lint on every PR.",
  );
  match(text, /level: shadow\n {4}reason: /);
  equal(entry(text, "test-before-done").level, "enforce");
  equal(entry(text, "test-before-done").reason, undefined);
  skipping(s, { "lint-before-done": "CI runs pnpm lint.", "test-before-done": "CI runs pnpm test." });
  s.rules();
  text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), [...WORKFLOW, ...CHECKS]);
  deepEqual(
    CHECKS.map((id) => entry(text, id).level),
    ["shadow", "shadow"],
  );
  formatsClean(checks(s.root));
  skipping(s, {});
  s.rules();
  text = readFileSync(checks(s.root), "utf8");
  deepEqual(
    CHECKS.map((id) => [entry(text, id).level, entry(text, id).reason]),
    [
      ["enforce", undefined],
      ["enforce", undefined],
    ],
  );
});

test("jigo rules keeps checks skipped without a reason or that cannot be skipped", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint", test: "node --test", "test:navigation": "jigo navigation" } });
  writeFileSync(
    join(s.root, "package.json"),
    `${JSON.stringify({
      scripts: { lint: "oxlint", test: "node --test", "test:navigation": "jigo navigation" },
      jigo: { skipChecks: { "lint-before-done": " ", "navigation-before-done": "CI.", "no-force-push": "Fine." } },
    })}\n`,
  );
  const { stderr } = s.rules();
  match(stderr, /kept lint-before-done; jigo\.skipChecks can skip only lint-before-done and test-before-done/);
  match(stderr, /kept navigation-before-done/);
  match(stderr, /kept no-force-push/);
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...WORKFLOW, ...CHECKS, "navigation-before-done"]);
});

test("jigo rules shadows a skipped check in a tracked checks.yaml", (t) => {
  const s = sandbox(t);
  s.rules();
  execFileSync("git", ["add", "-f", ".ratchet/checks.yaml"], { cwd: s.root });
  skipping(s, { "test-before-done": "CI runs pnpm test on every PR." });
  s.rules();
  const text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), [...WORKFLOW, ...CHECKS]);
  equal(entry(text, "test-before-done").level, "shadow");
});

function optIn(s) {
  writeFileSync(join(s.root, "package.json"), '{"jigo":{"formalVerification":true}}\n');
}

const skills = (s, host = ".claude") => readdirSync(join(s.root, host, "skills"));

test("jigo rules copies the formal verification skills only while package.json asks for them", (t) => {
  const s = sandbox(t);
  const exclude = () => readFileSync(join(s.root, ".git", "info", "exclude"), "utf8");
  s.rules();
  for (const host of [".claude", ".codex", ".gemini"]) deepEqual(skills(s, host), DEFAULT_SKILLS);
  equal(exclude().includes("statechart"), false);
  optIn(s);
  s.rules();
  for (const host of [".claude", ".codex", ".gemini"]) deepEqual(skills(s, host), SKILLS);
  const before = exclude();
  writeFileSync(join(s.root, "package.json"), "{}\n");
  s.rules();
  for (const host of [".claude", ".codex", ".gemini"]) deepEqual(skills(s, host), DEFAULT_SKILLS);
  equal(exclude(), before, "other worktrees share the exclude file and may still hold copies");
});

test("jigo rules keeps a repo's own formal verification skills when it has not opted in", (t) => {
  const s = sandbox(t);
  const skill = (name) => join(s.root, ".claude", "skills", name, "SKILL.md");
  optIn(s);
  s.rules();
  writeFileSync(join(s.root, "package.json"), "{}\n");
  writeFileSync(skill("statechart"), "mine\n");
  const committed = skill("create-formal-verification-skill");
  writeFileSync(committed, "committed\n");
  execFileSync("git", ["add", "-f", committed], { cwd: s.root });
  s.rules();
  equal(readFileSync(skill("statechart"), "utf8"), "mine\n");
  deepEqual(skills(s), ["create-formal-verification-skill", ...DEFAULT_SKILLS, "statechart"].sort());
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").includes("statechart"), false);
  optIn(s);
  s.rules();
  equal(readFileSync(committed, "utf8"), "committed\n");
});

test("jigo rules copies the vendored skills, links them for every host and hides them from git", (t) => {
  const s = sandbox(t);
  optIn(s);
  mkdirSync(join(s.root, ".claude", "skills", "statechart"), { recursive: true });
  mkdirSync(join(s.root, ".gemini", "skills", "create-verification-skill"), { recursive: true });
  equal(s.rules().stderr, "");
  const exclude = () => readFileSync(join(s.root, ".git", "info", "exclude"), "utf8");
  const managed = exclude()
    .split("\n")
    .filter((line) => line.includes("/skills/"));
  equal(managed.length, (SKILLS.length - 1) * 3 - 1);
  for (const entry of managed) match(readFileSync(join(s.root, entry, "SKILL.md"), "utf8"), /^---\nname: /);
  equal(lstatSync(join(s.root, ".claude", "skills", "create-verification-skill")).isSymbolicLink(), false);
  equal(
    readlinkSync(join(s.root, ".codex", "skills", "create-verification-skill")),
    "../../.claude/skills/create-verification-skill",
  );
  equal(readdirSync(join(s.root, ".claude", "skills", "statechart")).length, 0);
  equal(readdirSync(join(s.root, ".gemini", "skills", "create-verification-skill")).length, 0);
  const before = exclude();
  writeFileSync(join(s.root, ".claude", "skills", "create-verification-skill", "SKILL.md"), "stale\n");
  s.rules();
  equal(exclude(), before);
  match(readFileSync(join(s.root, ".claude", "skills", "create-verification-skill", "SKILL.md"), "utf8"), /^---\n/);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
});

test("jigo rules does nothing in CI or inside jigo itself", (t) => {
  const s = sandbox(t);
  equal(s.rules(s.root, { CI: "true" }).status, 0);
  equal(existsSync(checks(s.root)), false);
  const before = readFileSync(join(jigo, ".ratchet", "checks.yaml"), "utf8");
  equal(s.rules(jigo).status, 0);
  equal(readFileSync(join(jigo, ".ratchet", "checks.yaml"), "utf8"), before);
});

test("jigo rules never fails the install when it cannot write the rules", (t) => {
  const s = sandbox(t);
  writeFileSync(join(s.root, ".ratchet"), "not a directory\n");
  const result = s.rules();
  equal(result.status, 0);
  equal(result.stderr.startsWith("jigo rules: could not write the agent guardrails"), true);
});

test("jigo rules keeps the guardrails when pnpm-lock.yaml pins a newer jigo", (t) => {
  const s = sandbox(t, { scripts: { lint: "oxlint", test: "node --test", "test:navigation": "jigo navigation" } });
  const { version: own } = JSON.parse(readFileSync(join(jigo, "package.json"), "utf8"));
  const lock = (pin) =>
    writeFileSync(
      join(s.root, "pnpm-lock.yaml"),
      `lockfileVersion: '9.0'\nimporters:\n  .:\n    devDependencies:\n      '@mapringg/jigo':\n        specifier: ${pin}\n        version: ${pin}(yaml@2.9.1)\n`,
    );
  mkdirSync(dirname(checks(s.root)), { recursive: true });
  const kept = "ratchet: 1\nchecks: []\n";
  writeFileSync(checks(s.root), kept);
  execFileSync("git", ["add", ".ratchet/checks.yaml"], { cwd: s.root, env: s.env });
  lock("999.0.0");
  const result = s.rules();
  equal(result.status, 0);
  equal(
    result.stderr,
    `jigo rules: kept the agent guardrails; jigo ${own} is older than the 999.0.0 pnpm-lock.yaml pins. Run pnpm install.\n`,
  );
  const start = s.hook("SessionStart");
  equal(start.status, 0);
  match(JSON.parse(start.stdout).systemMessage, /is older than the 999\.0\.0 pnpm-lock\.yaml pins/);
  equal(readFileSync(checks(s.root), "utf8"), kept);
  lock(own);
  equal(s.rules().stderr, "");
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...WORKFLOW, ...CHECKS, "navigation-before-done"]);
});

test("jigo rules reads the jigo pin from a two-document pnpm 12 lockfile", (t) => {
  const s = sandbox(t);
  const { version: own } = JSON.parse(readFileSync(join(jigo, "package.json"), "utf8"));
  const fixture = readFileSync(join(import.meta.dirname, "fixtures", "pnpm-12", "pnpm-lock.yaml"), "utf8");
  equal(fixture.match(/^---$/gm).length, 2);
  const lock = (pin) => writeFileSync(join(s.root, "pnpm-lock.yaml"), fixture.replaceAll("2.9.8", pin));
  lock("999.0.0");
  const kept = s.rules();
  deepEqual(
    [kept.status, kept.stderr],
    [
      0,
      `jigo rules: kept the agent guardrails; jigo ${own} is older than the 999.0.0 pnpm-lock.yaml pins. Run pnpm install.\n`,
    ],
  );
  equal(existsSync(checks(s.root)), false);
  lock(own);
  const written = s.rules();
  deepEqual([written.status, written.stderr], [0, ""]);
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...WORKFLOW, ...CHECKS]);
});

for (const [name, write] of [
  ["invalid YAML", (path) => writeFileSync(path, "---\nlockfileVersion: '9.0'\n---\nimporters: [\n")],
  ["a directory", (path) => mkdirSync(path)],
]) {
  test(`jigo rules and the hook fail loudly when pnpm-lock.yaml is ${name}`, (t) => {
    const s = sandbox(t);
    write(join(s.root, "pnpm-lock.yaml"));
    const result = s.rules();
    equal(result.status, 1);
    match(
      result.stderr,
      /^jigo rules: could not read the @mapringg\/jigo pin from pnpm-lock\.yaml: .+ The agent guardrails were not written;/,
    );
    equal(existsSync(checks(s.root)), false);
    const start = s.hook("SessionStart");
    equal(start.status, 0);
    match(JSON.parse(start.stdout).systemMessage, /could not read the @mapringg\/jigo pin from pnpm-lock\.yaml/);
    const stop = s.hook("Stop");
    match(stop.stderr, /could not read the @mapringg\/jigo pin/);
    equal(existsSync(checks(s.root)), false);
  });
}

test("jigo ratchet passes the hook to the pinned binary and refreshes rules at session start", (t) => {
  const s = sandbox(t);
  equal(s.hook("SessionStart", '{"a":1}').status, 0);
  equal(existsSync(checks(s.root)), true);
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

test("jigo ratchet restores missing or stale rules on any hook", (t) => {
  const s = sandbox(t);
  equal(s.hook("PreToolUse").status, 0);
  const fresh = readFileSync(checks(s.root), "utf8");
  rmSync(dirname(checks(s.root)), { recursive: true });
  equal(s.hook("Stop").status, 0);
  equal(readFileSync(checks(s.root), "utf8"), fresh);
  const past = new Date(Date.now() - 60_000);
  utimesSync(checks(s.root), past, past);
  writeFileSync(join(s.root, "package.json"), "{}\n");
  s.hook("PostToolUse");
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), WORKFLOW);
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "jigo-workflow.md"), "old\n");
  s.hook("PostToolUse");
  equal(existsSync(rules(s.root)), false);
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

test("jigo ratchet lets only develop fast-forward main", (t) => {
  const s = sandbox(t);
  const doc = parse(readFileSync(join(jigo, ".ratchet", "checks.yaml"), "utf8"));
  const rule = doc.checks.find(({ id }) => id === "no-push-default-branch");
  const blocked = new RegExp(rule.match.pattern);
  const sources = ["develop", "origin/develop", "refs/heads/develop", "refs/remotes/origin/develop"];
  for (const source of sources) {
    for (const target of ["main", "refs/heads/main"]) {
      const command = `git push origin ${source}:${target}`;
      equal(blocked.test(command), false, command);
      equal(push(s, command), "ratchet", command);
      for (const flag of ["-f", "-uf", "--force", "--force-with-lease", "--force-if-includes"]) {
        equal(blocked.test(`git push ${flag} origin ${source}:${target}`), true, flag);
        equal(blocked.test(`${command} ${flag}`), true, flag);
      }
      equal(blocked.test(`git push origin +${source}:${target}`), true, command);
    }
    for (const target of ["master", "develop"])
      equal(blocked.test(`git push origin ${source}:${target}`), true, `${source}:${target}`);
    for (let at = 0; at <= source.length; at += 1) {
      const [head, tail] = [source.slice(0, at), source.slice(at)];
      for (const near of [head, tail, `${head}x${tail}`, `${head}/${tail}`, head + tail.slice(1)])
        if (!sources.includes(near)) equal(blocked.test(`git push origin ${near}:main`), true, near);
    }
  }
});

test("jigo is the only command the package installs", () => {
  const { bin } = JSON.parse(readFileSync(join(jigo, "package.json"), "utf8"));
  deepEqual(bin, { jigo: "./bin/jigo" });
});

test("jigo prints usage for an unknown command", () => {
  const result = spawnSync(cli, ["nope"], { encoding: "utf8" });
  equal(result.status, 1);
  match(result.stderr, /Usage: jigo <command>/);
});

test("jigo rules runs where the package's dependencies are not installed yet", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-bare-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ["package.json", "core", "ratchet", ".ratchet"])
    cpSync(join(jigo, path), join(root, path), {
      recursive: true,
      filter: (source) => !source.split(sep).includes("node_modules"),
    });
  const result = spawnSync(process.execPath, [join(root, "core", "cli", "rules.mjs")], {
    cwd: root,
    env: { ...process.env, CI: "true" },
    encoding: "utf8",
  });
  equal(result.status, 0, result.stderr);
});
