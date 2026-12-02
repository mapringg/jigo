import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { githubRepo } from "../packages/create-mapringg-repo/github.mjs";
import { configure } from "../packages/create-mapringg-repo/setup.mjs";

const creator = join(import.meta.dirname, "../packages/create-mapringg-repo");
const cli = join(creator, "cli.mjs");
const setup = join(creator, "setup.mjs");
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
const bundled = `v${version}`;
const LEAKS =
  "git archive HEAD | docker run --rm -i --entrypoint sh ghcr.io/gitleaks/gitleaks:v8.30.1 -c 'mkdir /tmp/repo && tar -x -C /tmp/repo && gitleaks dir /tmp/repo --no-banner --redact'";
const mock = `#!/usr/bin/env node
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
const store = process.env.CREATOR_TEST_STORE;
const log = join(store, "calls");
const add = (message) => writeFileSync(log, message + "\\n", { flag: "a" });
const localRepo = (name) => join(store, name + ".git");
const output = (value) => console.log(JSON.stringify(value));
const missing = () => { console.error("gh: Not Found (HTTP 404)"); process.exit(1); };
if (args[0] === "api") {
  const [, , method, path] = args;
  if (args[1] === "user") console.log("owner");
  else if (path.includes("/check-runs?")) output({check_runs: [{status: "completed", conclusion: "success"}]});
  else if (path.includes("/protection")) {
    if (method === "GET") missing();
    add("protected"); output({});
  } else {
    const name = path.split("/")[2];
    if (!existsSync(localRepo(name))) missing();
    if (method === "PATCH") add("settings");
    output({name, visibility: "private", permissions: {admin: true}, default_branch: "main",
      html_url: "https://github.com/owner/" + name, clone_url: "https://github.com/owner/" + name + ".git",
      allow_merge_commit: false, allow_rebase_merge: false, allow_squash_merge: true,
      squash_merge_commit_title: "PR_TITLE", squash_merge_commit_message: "BLANK"});
  }
} else if (args[0] === "repo" && args[1] === "create") {
  const name = args[2].split("/").at(-1);
  execFileSync("git", ["init", "--bare", "-b", "main", localRepo(name)]);
  execFileSync("git", ["remote", "add", "origin", "https://github.com/owner/" + name + ".git"]);
  add("created");
} else if (args[0] === "repo" && args[1] === "clone") {
  execFileSync("git", ["clone", localRepo("template"), args[3]]);
} else if (args[0] === "pr") {
  const prFile = join(store, "pr");
  if (args[1] === "list") output(existsSync(prFile) ? [JSON.parse(readFileSync(prFile))] : []);
  else {
    const fail = join(store, "fail-once");
    if (existsSync(fail)) {
      require("node:fs").unlinkSync(fail);
      console.error("simulated disconnect");
      process.exit(1);
    }
    const branch = args[args.indexOf("--head") + 1];
    const headRefOid = execFileSync("git", ["ls-remote", "origin", "refs/heads/" + branch], {encoding: "utf8"}).split("\t")[0];
    const url = "https://github.com/owner/existing/pull/1";
    writeFileSync(prFile, JSON.stringify({number: 1, url, headRefName: branch, headRefOid}));
    writeFileSync(join(store, "body"), readFileSync(0));
    add("pr");
    console.log(url);
  }
} else process.exit(99);
`;

function sandbox(t) {
  const root = mkdtempSync(join(tmpdir(), "standard-creator-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = join(root, "remote");
  const bin = join(root, "bin");
  mkdirSync(remote);
  mkdirSync(bin);
  writeFileSync(join(bin, "gh"), mock, { mode: 0o755 });
  writeFileSync(join(bin, "pnpm"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    CREATOR_TEST_STORE: remote,
    GIT_CONFIG_COUNT: "5",
    GIT_CONFIG_KEY_0: "user.name",
    GIT_CONFIG_VALUE_0: "Setup Test",
    GIT_CONFIG_KEY_1: "user.email",
    GIT_CONFIG_VALUE_1: "test@example.com",
    GIT_CONFIG_KEY_2: `url.file://${remote}/.insteadOf`,
    GIT_CONFIG_VALUE_2: "https://github.com/owner/",
    GIT_CONFIG_KEY_3: "commit.gpgsign",
    GIT_CONFIG_VALUE_3: "false",
    GIT_CONFIG_KEY_4: `url.file://${remote}/standard.git.insteadOf`,
    GIT_CONFIG_VALUE_4: "https://github.com/mapringg/standard",
  };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  const standard = join(root, "standard");
  mkdirSync(standard);
  git(standard, "init", "-b", "main");
  const tagged = {};
  for (const name of ["v1.9.0", bundled, "v1.10.0"]) {
    git(standard, "commit", "--allow-empty", "-m", name);
    git(standard, "tag", "-a", name, "-m", name);
    tagged[name] = git(standard, "rev-parse", "HEAD");
  }
  git(root, "clone", "--bare", "-q", standard, join(remote, "standard.git"));
  return {
    env,
    tagged,
    root,
    remote,
    git,
    run: (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], { cwd, env, encoding: "utf8" }),
  };
}

function setupRepo(s, name) {
  const work = join(s.root, name);
  mkdirSync(work);
  s.git(work, "init", "-b", "main");
  s.git(s.root, "init", "--bare", "-b", "main", join(s.remote, `${name}.git`));
  s.git(work, "remote", "add", "origin", `https://github.com/owner/${name}.git`);
  return work;
}

function commit(s, work) {
  s.git(work, "add", "--all");
  s.git(work, "commit", "-m", "Existing files");
  s.git(work, "push", "origin", "main");
}

test("creates a plain private repository with one root and safely reruns", (t) => {
  const s = sandbox(t);
  const first = s.run(s.root, "--name", "plain-demo", "--type", "plain");
  equal(first.status, 0, first.stderr);
  match(first.stdout, /Check passed/);
  const local = join(s.root, "plain-demo");
  equal(s.git(local, "log", "--format=%s"), "Initial commit");
  match(readFileSync(join(local, "AGENTS.md"), "utf8"), /capture\/SKILL\.md/);
  const agents = readFileSync(join(local, "AGENTS.md"), "utf8");
  match(agents, /standard\/blob\/main\/\.claude\/skills\/pr\/SKILL\.md/);
  const updates = readFileSync(join(local, ".github", "dependabot.yml"), "utf8");
  match(updates, /^updates:\n  - package-ecosystem: github-actions\n    directory: \/\n/m);
  match(updates, /interval: weekly\n    cooldown:\n      default-days: 1\n/);
  equal(updates.includes("package-ecosystem: npm"), false);
  const merge = readFileSync(join(local, ".github", "workflows", "standard-updates.yml"), "utf8");
  match(merge, /workflows: \["CI"\]/);
  match(merge, /--match-head-commit "\$SHA"/);
  const workflow = readFileSync(join(local, ".github", "workflows", "ci.yml"), "utf8");
  match(workflow, /^name: CI\n/);
  match(
    workflow,
    /persist-credentials: false\n      - name: Scan for leaks\n        run: git archive HEAD \| docker run .*gitleaks/,
  );
  match(readFileSync(join(local, ".gitignore"), "utf8"), /node_modules\//);
  match(workflow, new RegExp(`check-pr@${s.tagged[bundled]} # ${bundled}\\n`));
  const second = s.run(s.root, "--name", "plain-demo", "--type", "plain");
  equal(second.status, 0, second.stderr);
  match(second.stdout, /Already aligned/);
  equal(readFileSync(join(s.remote, "calls"), "utf8").match(/created/g)?.length, 1);
});

test("creates an app from the template and resumes with no duplicate history", (t) => {
  const s = sandbox(t);
  const template = setupRepo(s, "template");
  writeFileSync(
    join(template, "package.json"),
    '{"name":"monorepo","scripts":{"lint":"oxlint","test":"node --test"}}\n',
  );
  writeFileSync(join(template, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  mkdirSync(join(template, ".github", "workflows"), { recursive: true });
  writeFileSync(join(template, ".github", "workflows", "deploy-production.yml"), "on: push\njobs: {}\n");
  commit(s, template);
  const created = s.run(s.root, "--name", "app-demo", "--type", "app");
  equal(created.status, 0, created.stderr);
  const local = join(s.root, "app-demo");
  equal(s.git(local, "log", "--format=%s"), "Initial commit");
  match(readFileSync(join(local, "package.json"), "utf8"), /"name":\s*"app-demo"/);
  match(readFileSync(join(local, ".github", "workflows", "deploy-production.yml"), "utf8"), /on: workflow_dispatch/);
});

test("adopts an existing branch, recovers after the push, and reuses its PR", (t) => {
  const s = sandbox(t);
  const local = setupRepo(s, "existing");
  writeFileSync(join(local, "README.md"), "# Existing\n");
  commit(s, local);
  writeFileSync(join(local, "local.txt"), "Keep my work\n");
  writeFileSync(join(s.remote, "fail-once"), "");
  const first = s.run(local, "--type", "plain");
  equal(first.status, 1);
  match(first.stderr, /simulated disconnect/);
  const second = s.run(local, "--type", "plain");
  equal(second.status, 0, second.stderr);
  match(second.stdout, /Setup PR:.*\/pull\/1/);
  const third = s.run(local, "--type", "plain");
  equal(third.status, 0, third.stderr);
  match(third.stdout, /Setup PR:.*\/pull\/1/);
  equal(readFileSync(join(s.remote, "calls"), "utf8").match(/^pr$/gm)?.length, 1);
  equal(s.git(local, "log", "--format=%s"), "Existing files");
  equal(readFileSync(join(local, "local.txt"), "utf8"), "Keep my work\n");
  const body = readFileSync(join(s.remote, "body"), "utf8");
  match(body, /\*\*Before:\*\*.+\n- \*\*After:\*\*.+/);
});

test("updates an app checker while preserving other workflows and is idempotent", (t) => {
  const { root } = sandbox(t);
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(
    join(root, "package.json"),
    '{"devDependencies":{"@mapringg/standard":"github:mapringg/standard#v1.10.0"}}\n',
  );
  writeFileSync(join(root, "AGENTS.md"), "# App\n\n## Sources\n\n- [Product guide](PRODUCT.md)\n");
  const path = join(dir, "ci.yml");
  writeFileSync(
    path,
    "on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\njobs:\n  check:\n    name: Check\n    steps:\n      - run: pnpm lint\n",
  );
  const unrelated = join(dir, "deploy.yml");
  writeFileSync(unrelated, "on: workflow_dispatch\n");
  writeFileSync(
    join(root, ".github", "dependabot.yml"),
    'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule:\n      interval: monthly\n      day: friday\n    groups:\n      npm:\n        patterns: ["*"]\n  - package-ecosystem: docker\n    directory: /apps/api\n    schedule:\n      interval: weekly\n      day: monday\n',
  );
  deepEqual(configure(root, "app"), { check: "Check", updateLock: true });
  match(readFileSync(join(root, "package.json"), "utf8"), new RegExp(`"@mapringg/standard":"${version}"`));
  const updates = readFileSync(join(root, ".github", "dependabot.yml"), "utf8");
  match(updates, /groups:\n\s+mapringg-standard:\n\s+patterns:\n\s+- "@mapringg\/standard"\n\s+npm:/);
  match(updates, /interval: weekly/);
  equal(updates.includes("monthly"), false);
  equal(updates.includes("friday"), false);
  match(
    updates,
    /package-ecosystem: docker\n    directory: \/apps\/api\n    schedule:\n      interval: weekly\n      day: monday\n    cooldown:/,
  );
  equal(updates.match(/default-days: 1/g)?.length, 3);
  match(updates, /package-ecosystem: github-actions/);
  match(readFileSync(join(dir, "standard-updates.yml"), "utf8"), /workflows: \[".github\/workflows\/ci.yml"\]/);
  const once = readFileSync(path, "utf8");
  match(once, /edited/);
  match(once, /branches: \[main\]/);
  const doc = readFileSync(join(root, "AGENTS.md"), "utf8");
  match(doc, /node_modules\/@mapringg\/standard.*capture\/SKILL\.md/);
  match(doc, /Product guide/);
  deepEqual(configure(root, "app"), { check: "Check", updateLock: false });
  equal(readFileSync(path, "utf8"), once);
  equal(readFileSync(join(root, "AGENTS.md"), "utf8"), doc);
  equal(readFileSync(join(root, ".github", "dependabot.yml"), "utf8"), updates);
  equal(readFileSync(unrelated, "utf8"), "on: workflow_dispatch\n");
  equal(existsSync(join(dir, "standard-pr.yml")), false);
  equal(githubRepo("git@github.com:some-owner/my-app.git"), "some-owner/my-app");
});

test("repins the shared check, adds a leak scan, and moves it to ci.yml", (t) => {
  const s = sandbox(t);
  const dir = join(s.root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(s.root, "package.json"), '{"name":"plain"}\n');
  writeFileSync(join(s.root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  const path = join(dir, "standard-pr.yml");
  writeFileSync(
    path,
    "name: Standard\non:\n  pull_request:\n    types: [opened]\njobs:\n  check:\n    name: Check\n    steps:\n      - uses: actions/checkout@v5\n      - if: github.event_name == 'pull_request' && steps.earlier.outputs.passed != 'true' && github.actor != 'dependabot'\n        run: echo ok\n      - uses: mapringg/standard/.github/actions/check-pr@0000000 # v1.9.0\n",
  );
  const script = `import { configure } from ${JSON.stringify(setup)}; configure(${JSON.stringify(s.root)}, "plain");`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: s.env, encoding: "utf8" });
  equal(result.status, 0, result.stderr);
  equal(existsSync(path), false);
  const workflow = readFileSync(join(dir, "ci.yml"), "utf8");
  match(workflow, /^name: CI\n/);
  match(workflow, /checkout@v5\n      - name: Scan for leaks\n/);
  match(workflow, /passed != 'true' && github.actor != 'dependabot'\n/);
  match(readFileSync(join(dir, "standard-updates.yml"), "utf8"), /workflows: \["CI"\]/);
  match(workflow, new RegExp(`check-pr@${s.tagged[bundled]} # ${bundled}\\n`));
  match(workflow, /types: \[opened, synchronize, reopened, edited\]/);
  equal(readFileSync(join(s.root, ".github", "dependabot.yml"), "utf8").includes("package-ecosystem: npm"), false);
  equal(existsSync(join(s.root, "pnpm-workspace.yaml")), false);
});

test("adds a leak scan after checkout without rewrapping the workflow", (t) => {
  const { root } = sandbox(t);
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(join(root, "package.json"), '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
  const before =
    "name: CI\non:\n  pull_request:\n    types: [opened, synchronize, reopened, edited]\njobs:\n  check:\n    name: Check\n    steps:\n      - uses: actions/checkout@v5\n        with:\n          fetch-depth: 0\n\n      - run: docker run --detach\n          --tmpfs /data/db\n      - run: pnpm lint\n";
  writeFileSync(join(dir, "ci.yml"), before);
  configure(root, "app");
  const leak = `      - name: Scan for leaks\n        run: ${LEAKS}\n`;
  equal(readFileSync(join(dir, "ci.yml"), "utf8"), before.replace("fetch-depth: 0\n", `fetch-depth: 0\n${leak}`));
});

test("moves a workspace leak scan to tracked files only", (t) => {
  const { root } = sandbox(t);
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(join(root, "package.json"), '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
  const before = `name: CI\non:\n  pull_request:\n    types: [opened, synchronize, reopened, edited]\njobs:\n  check:\n    name: Check\n    steps:\n      - uses: actions/checkout@v5\n      - name: Scan for leaks\n        run: docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 dir /repo --no-banner --redact\n      - run: pnpm lint\n`;
  writeFileSync(join(dir, "ci.yml"), before);
  configure(root, "app");
  const after = readFileSync(join(dir, "ci.yml"), "utf8");
  equal(
    after,
    before.replace(
      `run: docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 dir /repo --no-banner --redact`,
      `run: ${LEAKS}`,
    ),
  );
  equal(parse(after).jobs.check.steps[1].run, LEAKS);
});

test("adds edit events to a bare pull_request trigger", (t) => {
  const { root } = sandbox(t);
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(join(root, "package.json"), '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
  writeFileSync(join(dir, "ci.yml"), "on:\n  pull_request:\njobs:\n  check:\n    steps:\n      - run: pnpm lint\n");
  deepEqual(configure(root, "app"), { check: "check", updateLock: true });
  match(
    readFileSync(join(dir, "ci.yml"), "utf8"),
    /pull_request:\n\s+types: \[opened, synchronize, reopened, edited\]\n/,
  );
});

for (const [form, on, events] of [
  ["scalar", "on: pull_request\n", { pull_request: { types: ["opened", "synchronize", "reopened", "edited"] } }],
  [
    "sequence",
    "on: [push, pull_request]\n",
    { push: null, pull_request: { types: ["opened", "synchronize", "reopened", "edited"] } },
  ],
  [
    "mapping",
    "on:\n  push:\n    branches: [main]\n  pull_request:\n    types: [opened]\n",
    {
      push: { branches: ["main"] },
      pull_request: { types: ["opened", "synchronize", "reopened", "edited"] },
    },
  ],
]) {
  test(`adds edit events to a ${form} on trigger`, (t) => {
    const { root } = sandbox(t);
    const dir = join(root, ".github", "workflows");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
    writeFileSync(join(root, "package.json"), '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
    writeFileSync(join(dir, "ci.yml"), `${on}jobs:\n  check:\n    steps:\n      - run: pnpm lint\n`);
    deepEqual(configure(root, "app"), { check: "check", updateLock: true });
    const once = readFileSync(join(dir, "ci.yml"), "utf8");
    deepEqual(parse(once).on, events);
    configure(root, "app");
    equal(readFileSync(join(dir, "ci.yml"), "utf8"), once);
  });
}

function pnpmApp(root, manifest) {
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(join(dir, "ci.yml"), "on:\n  pull_request:\njobs:\n  check:\n    steps:\n      - run: pnpm lint\n");
  writeFileSync(join(root, "package.json"), manifest);
  writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
}

test("exempts Standard from the pnpm release age once", (t) => {
  const { root } = sandbox(t);
  pnpmApp(root, '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    "packages:\n  - apps/*\nminimumReleaseAgeExclude:\n  - vitest@5.1.1\n",
  );
  configure(root, "app");
  const expected = 'packages:\n  - apps/*\nminimumReleaseAgeExclude:\n  - vitest@5.1.1\n  - "@mapringg/standard"\n';
  equal(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"), expected);
  configure(root, "app");
  equal(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"), expected);
});

test("pins the newest Standard release when run outside the Standard package", (t) => {
  const s = sandbox(t);
  const copy = join(s.root, "node_modules", "create-mapringg-repo");
  mkdirSync(copy, { recursive: true });
  writeFileSync(join(copy, "release.mjs"), readFileSync(join(creator, "release.mjs")));
  writeFileSync(join(dirname(dirname(copy)), "package.json"), '{"name":"dlx-host"}\n');
  const script = 'import("./release.mjs").then((r) => console.log(r.releaseTag(), r.releaseSha()))';
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: copy,
    env: s.env,
    encoding: "utf8",
  });
  equal(result.status, 0, result.stderr);
  equal(result.stdout.trim(), `v1.10.0 ${s.tagged["v1.10.0"]}`);
});

test("adoption commits fail-open Ratchet hooks that also reach fresh worktrees", (t) => {
  const s = sandbox(t);
  pnpmApp(
    s.root,
    `${JSON.stringify({ scripts: { prepare: "git config core.hooksPath .githooks", lint: "oxlint", test: "node --test" }, devDependencies: { "@mapringg/standard": "1.0.0" } }, null, 2)}\n`,
  );
  const guard = { matcher: "Bash", hooks: [{ type: "command", command: "node guard.mjs" }] };
  mkdirSync(join(s.root, ".claude"));
  writeFileSync(
    join(s.root, ".claude", "settings.json"),
    JSON.stringify({ attribution: {}, hooks: { PreToolUse: [guard] } }),
  );
  configure(s.root, "app");
  const manifest = readFileSync(join(s.root, "package.json"), "utf8");
  equal(JSON.parse(manifest).scripts.prepare, "git config core.hooksPath .githooks && standard-rules");
  match(manifest, /^\{\n {2}"scripts"/);
  const claude = JSON.parse(readFileSync(join(s.root, ".claude", "settings.json"), "utf8"));
  deepEqual(claude.hooks.PreToolUse[0], guard);
  deepEqual(Object.keys(claude.hooks), ["PreToolUse", "SessionStart", "PostToolUse", "PostToolUseFailure", "Stop"]);
  const codex = JSON.parse(readFileSync(join(s.root, ".codex", "hooks.json"), "utf8"));
  match(codex.hooks.PreToolUse[1].matcher, /apply_patch/);
  equal(codex.hooks.Stop[0].hooks[0].command.endsWith("standard-ratchet Stop --harness codex"), true);
  const once = ["package.json", ".claude/settings.json", ".codex/hooks.json"].map((path) =>
    readFileSync(join(s.root, path), "utf8"),
  );
  configure(s.root, "app");
  deepEqual(
    ["package.json", ".claude/settings.json", ".codex/hooks.json"].map((path) =>
      readFileSync(join(s.root, path), "utf8"),
    ),
    once,
  );

  const log = join(s.root, "ratchet.log");
  writeFileSync(
    join(s.root, "bin", "ratchet"),
    `#!/bin/sh\necho "$PWD $*" >> ${JSON.stringify(log)}\ncat >/dev/null\n`,
    { mode: 0o755 },
  );
  const work = join(s.root, "work");
  mkdirSync(join(work, ".claude"), { recursive: true });
  s.git(work, "init", "-q", "-b", "main");
  writeFileSync(join(work, "package.json"), manifest);
  writeFileSync(join(work, ".claude", "settings.json"), once[1]);
  writeFileSync(join(work, ".gitignore"), "node_modules/\n");
  const standardDir = join(work, "node_modules", "@mapringg", "standard");
  mkdirSync(join(standardDir, "bin"), { recursive: true });
  for (const path of [
    "bin/standard-ratchet",
    "ratchet/release.json",
    ".claude/rules/workflow.md",
    ".claude/rules/checks.md",
  ]) {
    mkdirSync(dirname(join(standardDir, path)), { recursive: true });
    writeFileSync(join(standardDir, path), readFileSync(join(import.meta.dirname, "..", path)), { mode: 0o755 });
  }
  mkdirSync(join(work, "node_modules", ".bin"));
  symlinkSync(join(standardDir, "bin", "standard-ratchet"), join(work, "node_modules", ".bin", "standard-ratchet"));
  s.git(work, "add", "--all");
  s.git(work, "commit", "-q", "-m", "Adopt");
  const tree = join(s.root, "tree");
  s.git(work, "worktree", "add", "-q", "-b", "mapring/try", tree);
  const start = claude.hooks.SessionStart[0].hooks[0].command;
  const run = (cwd, command) =>
    spawnSync("sh", ["-c", command], {
      cwd,
      env: { ...s.env, XDG_CACHE_HOME: join(s.root, "none") },
      input: "{}",
      encoding: "utf8",
    });
  equal(run(tree, start).status, 0);
  equal(existsSync(join(tree, ".claude", "rules", "standard-workflow.md")), true);
  equal(readFileSync(log, "utf8"), `${tree} hook SessionStart\n`);
  equal(s.git(tree, "status", "--porcelain"), "");
  const bare = join(s.root, "bare");
  mkdirSync(bare);
  s.git(bare, "init", "-q");
  const off = run(bare, start);
  equal(off.status, 0);
  match(JSON.parse(off.stdout).systemMessage, /guardrails are off/);
});

test("adoption leaves prepare alone when Standard is not installed", (t) => {
  const { root } = sandbox(t);
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  writeFileSync(
    join(root, ".github", "workflows", "ci.yml"),
    `on:\n  pull_request:\njobs:\n  check:\n    steps:\n      - uses: mapringg/standard/.github/actions/check-pr@${bundled}\n`,
  );
  writeFileSync(join(root, "package.json"), '{"scripts":{"lint":"oxlint"}}\n');
  configure(root, "app");
  equal(readFileSync(join(root, "package.json"), "utf8"), '{"scripts":{"lint":"oxlint"}}\n');
  equal(existsSync(join(root, ".claude", "settings.json")), false);
});
