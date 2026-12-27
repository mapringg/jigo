import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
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
  symlinkSync,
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
const BASE = ["no-oversized-agent-docs"];
const NAVIGATION = { scripts: { test: "node --test", "test:navigation": "jigo navigation" } };
const DEFAULT_SKILLS = ["capture", "e2e", "verify"];
const PORTING_SKILLS = ["capture", "e2e", "parity", "verify"];
const RETIRED = "create-verification-skill";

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
  deepEqual(ids(text), BASE);
  equal(text.includes("pack:jigo-own"), false);
  s.rules();
  equal(readFileSync(checks(s.root), "utf8"), text);
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").match(/\.ratchet\/checks\.yaml/g).length, 1);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
  formatsClean(checks(s.root));
});

test("jigo rules ships the navigation guardrail only when test:navigation is configured", (t) => {
  const s = sandbox(t, NAVIGATION);
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...BASE, "no-untested-navigation"]);
  formatsClean(checks(s.root));
  writeFileSync(join(s.root, "package.json"), `${JSON.stringify({ scripts: { test: "node --test" } })}\n`);
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), BASE);
  for (const app of ["apps/store", '"apps/store"', "'./apps/store/'"]) {
    const script = `jigo navigation --app ${app}`;
    writeFileSync(join(s.root, "package.json"), `${JSON.stringify({ scripts: { "test:navigation": script } })}\n`);
    equal(s.rules().stderr, "");
    const text = readFileSync(checks(s.root), "utf8");
    equal(text.includes("apps/web/"), false, app);
    match(text, /- apps\/store\/src\/\*\*\n/, app);
  }
});

function write(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

test("jigo rules ships each detected check, fitted to the repo", (t) => {
  const s = sandbox(t);
  write(s.root, {
    "apps/api/package.json": JSON.stringify({
      name: "@app/api",
      scripts: { build: "tsdown" },
      exports: { "./client": { types: "./dist/client.d.ts", default: "./src/client.ts" } },
    }),
    "apps/web/package.json": JSON.stringify({ dependencies: { "@app/api": "workspace:*" } }),
    "apps/api/drizzle/meta/_journal.json": "{}",
    ".claude/skills/verify-shop/scripts/control-shop.mjs": "",
    ".claude/skills/verify-shop/scripts/control-shop.test.mjs": "",
    ".claude/skills/verify-shop/scripts/seed.sh": "",
    ".claude/skills/verify-shop/SKILL.md": "",
    "pnpm-workspace.yaml": "packages:\n  - apps/*\ncatalog:\n  react: 19.0.0\n",
    ".github/workflows/deploy.yml": "on: workflow_call\n",
  });
  s.rules();
  const text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), [
    ...BASE,
    "no-stale-api-types",
    "no-unverified-ui",
    "no-destructive-migrations",
    "no-uncataloged-versions",
    "no-inline-deploy-jobs",
  ]);
  deepEqual(entry(text, "no-stale-api-types").require.commands, ["pnpm --filter @app/api build"]);
  const script = ".claude/skills/verify-shop/scripts/control-shop.mjs";
  const seed = ".claude/skills/verify-shop/scripts/seed.sh";
  deepEqual(entry(text, "no-unverified-ui").require.commands, [
    script,
    `node ${script}`,
    seed,
    `sh ${seed}`,
    `bash ${seed}`,
  ]);
  match(entry(text, "no-unverified-ui").message, /^Drive the change with the verify-shop skill/);
  equal(text.includes("verify-app"), false);
  equal(text.includes("node .claude/skills/verify-shop/scripts/seed.sh"), false);
  write(s.root, {
    ".claude/skills/verify-shop/scripts/app.mjs": "",
    ".claude/skills/verify-old/scripts/run.mjs": "",
  });
  s.rules();
  const runs = entry(readFileSync(checks(s.root), "utf8"), "no-unverified-ui")
    .tests.flatMap(({ trace }) => trace)
    .flatMap(({ run }) => (run ? [run] : []));
  deepEqual(
    [...new Set(runs.map((run) => run.split(" ").find((word) => word.startsWith(".claude"))))],
    [".claude/skills/verify-shop/scripts/app.mjs"],
  );
  const launcher = ".claude/skills/verify-shop/scripts/app.mjs";
  deepEqual(entry(readFileSync(checks(s.root), "utf8"), "no-unverified-ui").require.commands, [
    launcher,
    `node ${launcher}`,
  ]);
  match(
    entry(readFileSync(checks(s.root), "utf8"), "no-unverified-ui").message,
    /^Drive the change with the verify-shop skill's/,
  );
  deepEqual(entry(text, "no-destructive-migrations").scope.paths, ["apps/api/drizzle/*.sql"]);
  formatsClean(checks(s.root));
  write(s.root, {
    "apps/api/package.json": JSON.stringify({ name: "@app/api", scripts: { build: "tsc" }, types: "./src/app.ts" }),
  });
  s.rules();
  equal(ids(readFileSync(checks(s.root), "utf8")).includes("no-stale-api-types"), false);
});

test("jigo rules ships no-hosted-runners from the default branch's workflows, not the PR's", (t) => {
  const s = sandbox(t);
  const git = (...args) => execFileSync("git", args, { cwd: s.root, env: s.env, encoding: "utf8" });
  const office = "jobs:\n  check:\n    runs-on: office\n";
  write(s.root, { ".github/workflows/ci.yml": office });
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "office");
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...BASE, "no-hosted-runners"]);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("switch", "-qc", "sam/hosted");
  write(s.root, { ".github/workflows/ci.yml": office.replace("office", "ubuntu-latest") });
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "hosted");
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...BASE, "no-hosted-runners"]);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  s.rules();
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), BASE);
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
    '  - id: no-todo\n    kind: action\n    from: { source: AGENTS.md, quote: "No todo." }\n' +
    '    level: shadow\n    match: { program: [todo] }\n    message: "Mine."\n' +
    '  - id: catalog-versions\n    kind: action\n    from: { source: owner, quote: "Renamed." }\n' +
    '    level: enforce\n    match: { program: [pnpm] }\n    message: "Renamed."\n' +
    '  - id: no-hand-publish\n    kind: action\n    from: { source: owner, quote: "Release." }\n' +
    '    level: enforce\n    match: { program: [npm] }\n    message: "Release."\n' +
    '  - id: no-force-push\n    kind: action\n    from: { source: "pack:jigo-workflow", quote: "Old." }\n' +
    '    level: enforce\n    match: { program: [git] }\n    message: "Old."\n';
  writeFileSync(checks(s.root), own);
  writeFileSync(join(s.root, ".git", "info", "exclude"), "/.ratchet/checks.yaml\n");
  match(s.rules().stderr, /kept catalog-versions; jigo renamed it to no-uncataloged-versions, which does not turn on/);
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), ["no-todo", "catalog-versions", "no-hand-publish", ...BASE]);
  writeFileSync(join(s.root, "pnpm-workspace.yaml"), "catalog:\n  react: 19.0.0\n");
  equal(s.rules().stderr, "");
  const text = readFileSync(checks(s.root), "utf8");
  deepEqual(ids(text), ["no-todo", "no-hand-publish", ...BASE, "no-uncataloged-versions"]);
  match(text, /# Repo rules\.\n/);
  match(text, /message: "Mine\."/);
  equal(text.includes('quote: "Old."'), false);
  equal(text.includes('quote: "Renamed."'), false);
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

test("jigo rules keeps a tracked rule that stops applying until a person retires it, and enforces it if it applies again", (t) => {
  const s = sandbox(t, NAVIGATION);
  const path = checks(s.root);
  const read = () => readFileSync(path, "utf8");
  const configure = (scripts) => writeFileSync(join(s.root, "package.json"), `${JSON.stringify({ scripts })}\n`);
  write(s.root, { "pnpm-workspace.yaml": "catalog:\n  react: 19.0.0\n" });
  s.rules();
  execFileSync("git", ["add", "-f", ".ratchet/checks.yaml"], { cwd: s.root });
  s.rules();
  const enforced = read();
  configure({ test: "node --test" });
  match(s.rules().stderr, /kept no-untested-navigation, which no longer applies[^\n]*Only a person can retire it/);
  equal(read(), enforced);
  const at = enforced.indexOf("- id: no-untested-navigation");
  const retired =
    enforced.slice(0, at) +
    enforced.slice(at).replace("level: enforce", 'level: warn\n    reason: "The app has no navigation tests"');
  writeFileSync(path, retired);
  for (let install = 0; install < 3; install += 1) {
    equal(s.rules().stderr, "");
    equal(read(), retired);
  }
  configure({ "test:navigation": "jigo navigation --app apps/store" });
  equal(s.rules().stderr, "");
  const again = entry(read(), "no-untested-navigation");
  equal(again.level, "enforce");
  equal(again.reason, undefined);
  equal(JSON.stringify(again).includes("apps/store/"), true);
  deepEqual(ids(read()), ids(enforced));
});

const entry = (text, id) => parse(text).checks.find((check) => check.id === id);

function optIn(s) {
  writeFileSync(join(s.root, "package.json"), '{"jigo":{"parity":true}}\n');
}

const skills = (s, host = ".claude") => readdirSync(join(s.root, host, "skills")).toSorted();

test("jigo rules copies the parity skill only while package.json asks for it", (t) => {
  const s = sandbox(t);
  const exclude = () => readFileSync(join(s.root, ".git", "info", "exclude"), "utf8");
  s.rules();
  for (const host of [".claude", ".codex", ".gemini"]) deepEqual(skills(s, host), DEFAULT_SKILLS);
  equal(exclude().includes("parity"), false);
  optIn(s);
  s.rules();
  for (const host of [".claude", ".codex", ".gemini"]) deepEqual(skills(s, host), PORTING_SKILLS);
  const before = exclude();
  writeFileSync(join(s.root, "package.json"), "{}\n");
  s.rules();
  for (const host of [".claude", ".codex", ".gemini"]) deepEqual(skills(s, host), DEFAULT_SKILLS);
  equal(exclude(), before, "other worktrees share the exclude file and may still hold copies");
});

test("jigo rules keeps a repo's own parity skill when it has not opted in", (t) => {
  const s = sandbox(t);
  const skill = join(s.root, ".claude", "skills", "parity", "SKILL.md");
  optIn(s);
  s.rules();
  writeFileSync(join(s.root, "package.json"), "{}\n");
  writeFileSync(skill, "mine\n");
  s.rules();
  equal(readFileSync(skill, "utf8"), "mine\n");
  equal(readFileSync(join(s.root, ".git", "info", "exclude"), "utf8").includes("parity"), false);
});

test("jigo rules removes the skills it no longer ships, but never a repo's own copy", (t) => {
  const s = sandbox(t);
  const own = "maintain-verification-skill";
  const target = `../../node_modules/@mapringg/jigo/vendor/pstack/skills/${RETIRED}`;
  for (const host of [".claude", ".codex", ".gemini"]) mkdirSync(join(s.root, host, "skills"), { recursive: true });
  symlinkSync(target, join(s.root, ".claude", "skills", RETIRED));
  symlinkSync(`../../.claude/skills/${RETIRED}`, join(s.root, ".codex", "skills", RETIRED));
  mkdirSync(join(s.root, ".claude", "skills", own));
  writeFileSync(join(s.root, ".claude", "skills", own, "SKILL.md"), "mine\n");
  writeFileSync(
    join(s.root, ".git", "info", "exclude"),
    `/.claude/skills/${RETIRED}\n/.codex/skills/${RETIRED}\n/.claude/skills/${own}\n`,
  );
  equal(s.rules().stderr, "");
  deepEqual(skills(s), ["capture", "e2e", own, "verify"]);
  deepEqual(skills(s, ".codex"), DEFAULT_SKILLS);
  equal(readFileSync(join(s.root, ".claude", "skills", own, "SKILL.md"), "utf8"), "mine\n");
});

test("jigo rules leaves a file alone where an old skill was, and still installs the others", (t) => {
  const s = sandbox(t);
  const path = join(s.root, ".claude", "skills", RETIRED);
  mkdirSync(join(s.root, ".claude", "skills"), { recursive: true });
  writeFileSync(path, "mine\n");
  writeFileSync(join(s.root, ".git", "info", "exclude"), `/.claude/skills/${RETIRED}\n`);
  equal(s.rules().stderr, "");
  equal(readFileSync(path, "utf8"), "mine\n");
  const exclude = readFileSync(join(s.root, ".git", "info", "exclude"), "utf8");
  equal(exclude.includes("/.claude/skills/verify\n"), true);
});

test("jigo rules copies the shipped skills, links them for every host and hides them from git", (t) => {
  const s = sandbox(t);
  optIn(s);
  mkdirSync(join(s.root, ".claude", "skills", "parity"), { recursive: true });
  mkdirSync(join(s.root, ".gemini", "skills", "verify"), { recursive: true });
  equal(s.rules().stderr, "");
  const exclude = () => readFileSync(join(s.root, ".git", "info", "exclude"), "utf8");
  const managed = exclude()
    .split("\n")
    .filter((line) => line.includes("/skills/"));
  equal(managed.length, (PORTING_SKILLS.length - 1) * 3 - 1);
  for (const entry of managed) match(readFileSync(join(s.root, entry, "SKILL.md"), "utf8"), /^---\nname: /);
  equal(lstatSync(join(s.root, ".claude", "skills", "verify")).isSymbolicLink(), false);
  equal(readlinkSync(join(s.root, ".codex", "skills", "verify")), "../../.claude/skills/verify");
  equal(readdirSync(join(s.root, ".claude", "skills", "parity")).length, 0);
  equal(readdirSync(join(s.root, ".gemini", "skills", "verify")).length, 0);
  const before = exclude();
  writeFileSync(join(s.root, ".claude", "skills", "verify", "SKILL.md"), "stale\n");
  s.rules();
  equal(exclude(), before);
  match(readFileSync(join(s.root, ".claude", "skills", "verify", "SKILL.md"), "utf8"), /^---\n/);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
});

test("jigo rules links the shipped skills from node_modules once jigo is installed there", (t) => {
  const s = sandbox(t);
  const skill = (name) => join(s.root, ".claude", "skills", name);
  optIn(s);
  s.rules();
  equal(lstatSync(skill("verify")).isSymbolicLink(), false);
  mkdirSync(join(s.root, "node_modules", "@mapringg"), { recursive: true });
  symlinkSync(jigo, join(s.root, "node_modules", "@mapringg", "jigo"));
  equal(s.rules().stderr, "");
  equal(readlinkSync(skill("verify")), "../../node_modules/@mapringg/jigo/.claude/skills/verify");
  equal(readlinkSync(skill("parity")), "../../node_modules/@mapringg/jigo/.claude/skills/parity");
  match(readFileSync(join(s.root, ".codex", "skills", "capture", "SKILL.md"), "utf8"), /^---\nname: capture\n/);
  rmSync(join(s.root, "node_modules"), { recursive: true });
  writeFileSync(join(s.root, "package.json"), "{}\n");
  s.rules();
  equal(lstatSync(skill("parity"), { throwIfNoEntry: false }), undefined);
  deepEqual(skills(s), DEFAULT_SKILLS);
  equal(execFileSync("git", ["status", "--porcelain"], { cwd: s.root, encoding: "utf8" }), "?? package.json\n");
});

test("jigo rules removes a copied old skill only when no file in it changed", (t) => {
  const s = sandbox(t);
  const name = "sample-skill";
  const dir = join(s.root, ".claude", "skills", name);
  const files = { "SKILL.md": "a\n", "references/b.md": "b\n" };
  const digest = createHash("sha256").update("SKILL.md\0a\n\0references/b.md\0b\n\0").digest("hex");
  const own = join(s.root, "..", "jigo");
  for (const path of ["bin", "core", "ratchet", ".claude", "package.json"])
    cpSync(join(jigo, path), join(own, path), { recursive: true });
  symlinkSync(join(jigo, "node_modules"), join(own, "node_modules"));
  const table = join(own, "core", "skills.mjs");
  writeFileSync(table, readFileSync(table, "utf8").replace("new Map([", `new Map([["${name}", "${digest}"],`));
  const install = (changes) => {
    write(dir, { ...files, ...changes });
    writeFileSync(join(s.root, ".git", "info", "exclude"), `/.claude/skills/${name}\n`);
    equal(spawnSync(join(own, "bin", "jigo"), ["rules"], { cwd: s.root, env: s.env, encoding: "utf8" }).stderr, "");
  };
  for (const [file, text] of [
    ["references/b.md", "mine\n"],
    ["references/notes.md", "mine\n"],
  ]) {
    install({ [file]: text });
    equal(readFileSync(join(dir, file), "utf8"), text);
    rmSync(dir, { recursive: true });
  }
  install({});
  equal(existsSync(dir), false);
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
  const s = sandbox(t, NAVIGATION);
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
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), [...BASE, "no-untested-navigation"]);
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
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), BASE);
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
  const s = sandbox(t, NAVIGATION);
  equal(s.hook("PreToolUse").status, 0);
  const fresh = readFileSync(checks(s.root), "utf8");
  rmSync(dirname(checks(s.root)), { recursive: true });
  equal(s.hook("Stop").status, 0);
  equal(readFileSync(checks(s.root), "utf8"), fresh);
  const past = new Date(Date.now() - 60_000);
  utimesSync(checks(s.root), past, past);
  writeFileSync(join(s.root, "package.json"), "{}\n");
  s.hook("PostToolUse");
  deepEqual(ids(readFileSync(checks(s.root), "utf8")), BASE);
  mkdirSync(rules(s.root), { recursive: true });
  writeFileSync(join(rules(s.root), "jigo-workflow.md"), "old\n");
  s.hook("PostToolUse");
  equal(existsSync(rules(s.root)), false);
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
