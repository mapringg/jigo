import { deepEqual, equal, match, throws } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { ciProblems } from "../core/ci.mjs";
import { repositoryDocProblems } from "../core/docs.mjs";
import { githubRepo } from "../packages/create-jigo/github.mjs";
import "./git.mjs";

const creator = join(import.meta.dirname, "../packages/create-jigo");
const cli = join(creator, "cli.mjs");
const setup = join(creator, "setup.mjs");
const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
const bundled = `v${version}`;
const LEAKS =
  "git archive HEAD | docker run --rm -i --entrypoint sh ghcr.io/gitleaks/gitleaks:v8.30.1 -c 'mkdir /tmp/repo && tar -x -C /tmp/repo && gitleaks dir /tmp/repo --no-banner --redact'";
const EVENTS = ["opened", "synchronize", "reopened", "ready_for_review", "closed"];
const CANONICAL = `name: CI
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, closed]
concurrency:
  group: ci-\${{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true
jobs:
  check:
    name: Check
    if: github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.event.action != 'closed')
    steps:
      - uses: actions/checkout@v5
        with:
          fetch-depth: 0
`;
const PR_STEP = "      - run: pnpm exec jigo pr\n        env:\n          GITHUB_TOKEN: ${{ github.token }}\n";
const PR_ENV = { GITHUB_TOKEN: "${{ github.token }}" };
const NODE_STEP = {
  uses: "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
  with: { "node-version": 26, "package-manager-cache": false },
};
const NPX_STEP = { name: "PR check", run: `npx --yes @mapringg/jigo@${version} pr`, env: PR_ENV };
const leaks = (s) => `mapringg/jigo/.github/actions/leaks@${s.tagged[bundled]} # ${bundled}`;
const ratchet = (s) => `      - uses: mapringg/jigo/.github/actions/ratchet@${s.tagged[bundled]} # ${bundled}\n`;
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
      allow_merge_commit: false, allow_rebase_merge: false, allow_squash_merge: true, allow_update_branch: true,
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
  const root = mkdtempSync(join(tmpdir(), "jigo-creator-"));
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
    GIT_CONFIG_COUNT: "6",
    GIT_CONFIG_KEY_0: "user.name",
    GIT_CONFIG_VALUE_0: "Setup Test",
    GIT_CONFIG_KEY_1: "user.email",
    GIT_CONFIG_VALUE_1: "test@example.com",
    GIT_CONFIG_KEY_2: `url.file://${remote}/.insteadOf`,
    GIT_CONFIG_VALUE_2: "https://github.com/owner/",
    GIT_CONFIG_KEY_3: "commit.gpgsign",
    GIT_CONFIG_VALUE_3: "false",
    GIT_CONFIG_KEY_4: `url.file://${remote}/jigo.git.insteadOf`,
    GIT_CONFIG_VALUE_4: "https://github.com/mapringg/jigo",
    GIT_CONFIG_KEY_5: "core.hooksPath",
    GIT_CONFIG_VALUE_5: "",
  };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: "pipe" }).trim();
  const jigo = join(root, "jigo");
  mkdirSync(jigo);
  git(jigo, "init", "-b", "main");
  const tagged = {};
  for (const name of ["v1.9.0", bundled, "v1.10.0"]) {
    git(jigo, "commit", "--allow-empty", "-m", name);
    git(jigo, "tag", "-a", name, "-m", name);
    tagged[name] = git(jigo, "rev-parse", "HEAD");
  }
  git(root, "clone", "--bare", "-q", jigo, join(remote, "jigo.git"));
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

function legacyApp(t) {
  const s = sandbox(t);
  const { root } = s;
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(join(root, "package.json"), '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
  return { s, root, dir };
}

test("creates a plain private repository with one root and safely reruns", (t) => {
  const s = sandbox(t);
  const first = s.run(s.root, "--name", "plain-demo", "--type", "plain");
  equal(first.status, 0, first.stderr);
  match(first.stdout, /Check passed/);
  const local = join(s.root, "plain-demo");
  equal(s.git(local, "log", "--format=%s"), "Initial commit");
  match(readFileSync(join(local, "AGENTS.md"), "utf8"), /capture\/SKILL\.md/);
  deepEqual(repositoryDocProblems(local), []);
  const agents = readFileSync(join(local, "AGENTS.md"), "utf8");
  match(agents, /jigo\/blob\/main\/\.claude\/skills\/pr\/SKILL\.md/);
  const updates = readFileSync(join(local, ".github", "dependabot.yml"), "utf8");
  match(updates, /^updates:\n  - package-ecosystem: github-actions\n    directory: \/\n/m);
  match(updates, /interval: weekly\n    cooldown:\n      default-days: 1\n/);
  equal(updates.includes("package-ecosystem: npm"), false);
  equal(existsSync(join(local, ".github", "workflows", "jigo-updates.yml")), false);
  const workflow = readFileSync(join(local, ".github", "workflows", "ci.yml"), "utf8");
  match(workflow, /^name: CI\n/);
  const { on, concurrency, jobs } = parse(workflow);
  deepEqual(on.pull_request.types, EVENTS);
  equal(
    jobs.check.if,
    "github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.event.action != 'closed')",
  );
  deepEqual(concurrency, {
    group:
      "ci-${{ github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || github.ref }}",
    "cancel-in-progress": true,
  });
  match(
    workflow,
    new RegExp(
      `persist-credentials: false\\n      - uses: mapringg/jigo/.github/actions/leaks@${s.tagged[bundled]} # ${bundled}\\n`,
    ),
  );
  match(readFileSync(join(local, ".gitignore"), "utf8"), /node_modules\//);
  equal(workflow.includes("actions/pr@"), false);
  deepEqual(jobs.check.steps.slice(2, 5), [{ run: "test -s AGENTS.md" }, NODE_STEP, NPX_STEP]);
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
  mkdirSync(join(template, "skills", "verify"), { recursive: true });
  writeFileSync(join(template, "skills", "verify", "notes.txt"), "");
  symlinkSync("skills", join(template, "linked"));
  commit(s, template);
  const created = s.run(s.root, "--name", "app-demo", "--type", "app");
  equal(created.status, 0, created.stderr);
  const local = join(s.root, "app-demo");
  equal(s.git(local, "log", "--format=%s"), "Initial commit");
  match(readFileSync(join(local, "package.json"), "utf8"), /"name":\s*"app-demo"/);
  equal(readlinkSync(join(local, "linked")), "skills");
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

test("moves a Standard app to jigo while preserving other workflows and is idempotent", (t) => {
  const { s, root, dir } = legacyApp(t);
  writeFileSync(
    join(root, "package.json"),
    '{"devDependencies":{"@mapringg/standard":"github:mapringg/standard#v1.10.0"}}\n',
  );
  writeFileSync(
    join(root, "AGENTS.md"),
    "# App\n\n## Sources\n\n- [Product guide](PRODUCT.md)\n- Use the [test-audit](node_modules/@mapringg/standard/.claude/skills/test-audit/SKILL.md) skill before a refactor.\n",
  );
  const path = join(dir, "ci.yml");
  writeFileSync(
    path,
    "on:\n  pull_request:\n    branches: [main]\n  push:\n    branches: [main]\njobs:\n  check:\n    name: Check\n    steps:\n      - run: pnpm lint\n",
  );
  const unrelated = join(dir, "deploy.yml");
  writeFileSync(unrelated, "on: workflow_dispatch\n");
  writeFileSync(
    join(root, ".github", "dependabot.yml"),
    'version: 2\nupdates:\n  - package-ecosystem: npm\n    directory: /\n    schedule:\n      interval: monthly\n      day: friday\n    groups:\n      mapringg-standard:\n        patterns: ["@mapringg/standard"]\n      npm:\n        patterns: ["*"]\n  - package-ecosystem: docker\n    directory: /apps/api\n    schedule:\n      interval: weekly\n      day: monday\n',
  );
  writeFileSync(join(dir, "standard-updates.yml"), "name: Standard updates\n");
  writeFileSync(join(dir, "jigo-updates.yml"), "name: jigo updates\n");
  deepEqual(configureIn(s, "app"), {
    check: "Check",
    retired: [],
    updateLock: true,
    scripts: [],
    layers: ["core", "typescript"],
  });
  const manifest = readFileSync(join(root, "package.json"), "utf8");
  match(manifest, new RegExp(`"@mapringg/jigo":"${version}"`));
  equal(manifest.includes("@mapringg/standard"), false);
  equal(JSON.parse(manifest).scripts.prepare, "jigo rules");
  equal(
    readFileSync(join(root, ".oxlintrc.json"), "utf8"),
    '{"extends":["./node_modules/@mapringg/jigo/typescript/oxlint.json"]}\n',
  );
  const updates = readFileSync(join(root, ".github", "dependabot.yml"), "utf8");
  match(updates, /groups:\n\s+mapringg-jigo:\n\s+patterns: \["@mapringg\/jigo"\]\n\s+npm:/);
  equal(updates.includes("standard"), false);
  equal(existsSync(join(dir, "standard-updates.yml")), false);
  match(updates, /interval: weekly/);
  equal(updates.includes("monthly"), false);
  equal(updates.includes("friday"), false);
  match(
    updates,
    /package-ecosystem: docker\n    directory: \/apps\/api\n    schedule:\n      interval: weekly\n      day: monday\n    cooldown:/,
  );
  equal(updates.match(/default-days: 1/g)?.length, 3);
  match(updates, /package-ecosystem: github-actions/);
  equal(existsSync(join(dir, "jigo-updates.yml")), false);
  const once = readFileSync(path, "utf8");
  equal(once.includes("edited"), false);
  match(once, /branches: \[main\]/);
  const doc = readFileSync(join(root, "AGENTS.md"), "utf8");
  match(doc, /node_modules\/@mapringg\/jigo.*capture\/SKILL\.md/);
  match(doc, /Product guide/);
  equal(doc.includes("test-audit"), false);
  deepEqual(configureIn(s, "app"), {
    check: "Check",
    retired: [],
    updateLock: false,
    scripts: ["prepare"],
    layers: ["core", "typescript"],
  });
  equal(readFileSync(path, "utf8"), once);
  equal(readFileSync(join(root, "AGENTS.md"), "utf8"), doc);
  equal(readFileSync(join(root, ".github", "dependabot.yml"), "utf8"), updates);
  equal(readFileSync(unrelated, "utf8"), "on: workflow_dispatch\n");
  equal(existsSync(join(dir, "jigo-pr.yml")), false);
  equal(githubRepo("git@github.com:some-owner/my-app.git"), "some-owner/my-app");
});

test("repins the shared check, adds a leak scan, and moves it to ci.yml", (t) => {
  const s = sandbox(t);
  const dir = join(s.root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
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
  match(workflow, /checkout@v5\n {8}with:\n {10}fetch-depth: 0\n {6}- uses: mapringg\/jigo\/\.github\/actions\/leaks@/);
  match(workflow, /passed != 'true' && github.actor != 'dependabot'\n/);
  equal(/actions\/(?:check-)?pr@/.test(workflow), false);
  match(workflow, new RegExp(`run: npx --yes @mapringg/jigo@${version} pr\\n`));
  match(workflow, /types: \[opened, synchronize, reopened, ready_for_review, closed\]/);
  equal(readFileSync(join(s.root, ".github", "dependabot.yml"), "utf8").includes("package-ecosystem: npm"), false);
  equal(existsSync(join(s.root, "pnpm-workspace.yaml")), false);
});

test("adds a leak scan after checkout without rewrapping the workflow", (t) => {
  const { s, dir } = legacyApp(t);
  const before = `${CANONICAL}\n      - run: docker run --detach\n          --tmpfs /data/db\n${PR_STEP}`;
  writeFileSync(join(dir, "ci.yml"), before);
  configureIn(s, "app");
  const leak = `      - uses: ${leaks(s)}\n`;
  equal(
    readFileSync(join(dir, "ci.yml"), "utf8"),
    before.replace("fetch-depth: 0\n", `fetch-depth: 0\n${leak}${ratchet(s)}`),
  );
});

test("adding the Ratchet step fetches the full history even when the PR check is already there", (t) => {
  const { s, dir } = legacyApp(t);
  const before = `${CANONICAL.replace("        with:\n          fetch-depth: 0\n", "")}${PR_STEP}`;
  writeFileSync(join(dir, "ci.yml"), before);
  configureIn(s, "app");
  match(readFileSync(join(dir, "ci.yml"), "utf8"), /checkout@v5\n {8}with:\n {10}fetch-depth: 0\n/);
});

test("replaces a plain inline leak scan with the action and keeps a customized one", (t) => {
  const { s, dir } = legacyApp(t);
  const path = join(dir, "ci.yml");
  for (const scan of [
    LEAKS,
    'docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 dir /repo --no-banner --redact',
  ]) {
    const before = `${CANONICAL}      - name: Scan for leaks\n        run: ${scan}\n${PR_STEP}`;
    writeFileSync(path, before);
    configureIn(s, "app");
    equal(
      readFileSync(path, "utf8"),
      before.replace(`run: ${scan}`, `uses: ${leaks(s)}`).replace("fetch-depth: 0\n", `fetch-depth: 0\n${ratchet(s)}`),
    );
  }
  const custom = `${CANONICAL}      - run: ${LEAKS}\n        shell: bash\n${PR_STEP}`;
  writeFileSync(path, custom);
  configureIn(s, "app");
  equal(readFileSync(path, "utf8"), custom.replace("fetch-depth: 0\n", `fetch-depth: 0\n${ratchet(s)}`));
});

test("adds the contract events to a bare pull_request trigger", (t) => {
  const { s, dir } = legacyApp(t);
  writeFileSync(join(dir, "ci.yml"), "on:\n  pull_request:\njobs:\n  check:\n    steps:\n      - run: pnpm lint\n");
  deepEqual(configureIn(s, "app"), {
    check: "Check",
    retired: ["check"],
    updateLock: true,
    scripts: [],
    layers: ["core", "typescript"],
  });
  match(
    readFileSync(join(dir, "ci.yml"), "utf8"),
    /pull_request:\n\s+types: \[opened, synchronize, reopened, ready_for_review, closed\]\n/,
  );
});

for (const [form, on, events] of [
  ["scalar", "on: pull_request\n", { pull_request: { types: EVENTS } }],
  ["sequence", "on: [push, pull_request]\n", { push: null, pull_request: { types: EVENTS } }],
  [
    "mapping",
    "on:\n  push:\n    branches: [main]\n  pull_request:\n    types: [opened]\n",
    {
      push: { branches: ["main"] },
      pull_request: { types: EVENTS },
    },
  ],
]) {
  test(`adds the contract events to a ${form} on trigger`, (t) => {
    const { s, dir } = legacyApp(t);
    writeFileSync(join(dir, "ci.yml"), `${on}jobs:\n  check:\n    steps:\n      - run: pnpm lint\n`);
    deepEqual(configureIn(s, "app"), {
      check: "Check",
      retired: ["check"],
      updateLock: true,
      scripts: [],
      layers: ["core", "typescript"],
    });
    const once = readFileSync(join(dir, "ci.yml"), "utf8");
    deepEqual(parse(once).on, events);
    configureIn(s, "app");
    equal(readFileSync(join(dir, "ci.yml"), "utf8"), once);
  });
}

for (const script of ["sh .github/check.sh", "sh .github/pr-check.sh", "./.github/pr-check.sh", ".githooks/pre-push"]) {
  test(`reuses the CI job that runs ${script} and keeps its draft and closed skip`, (t) => {
    const { s, root, dir } = legacyApp(t);
    writeFileSync(
      join(root, "package.json"),
      '{"scripts":{"prepare":"jigo rules"},"devDependencies":{"@mapringg/standard":"1.0.0"}}\n',
    );
    const before = `${CANONICAL}      - run: ${script}\n${PR_STEP}`;
    writeFileSync(join(dir, "ci.yml"), before);
    equal(configureIn(s, "app").check, "Check");
    const leak = `      - uses: ${leaks(s)}\n`;
    equal(
      readFileSync(join(dir, "ci.yml"), "utf8"),
      before.replace("fetch-depth: 0\n", `fetch-depth: 0\n${leak}${ratchet(s)}`),
    );
    equal(existsSync(join(dir, "jigo-pr.yml")), false);
    equal(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts.prepare, "jigo rules");
  });
}

const PR_WORKFLOW =
  "name: jigo\non:\n  pull_request:\njobs:\n  check:\n    name: jigo PR\n    steps:\n      - uses: actions/checkout@v5\n      - run: test -s AGENTS.md\n      - uses: mapringg/jigo/.github/actions/check-pr@0000000 # v2.0.0\n";
const SYNCED = {
  "a push-only workflow with a deploy job": {
    "ci.yml":
      "name: Build\non: push\njobs:\n  test:\n    steps:\n      - run: ./test\n  deploy:\n    needs: test\n    steps:\n      - run: ./deploy\n",
  },
  "a deploy job whose pushes cancel each other": {
    "ci.yml":
      "name: CI\non:\n  push:\n  pull_request:\nconcurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\njobs:\n  check:\n    steps:\n      - uses: actions/checkout@v5\n  deploy:\n    needs: [check]\n    concurrency: production\n    uses: ./.github/workflows/deploy.yml\n",
  },
  "a check group that merged PRs share with the base branch": {
    "ci.yml":
      "name: CI\non:\n  push:\n  pull_request:\njobs:\n  check:\n    concurrency:\n      group: ci-check-${{ github.ref }}\n      cancel-in-progress: true\n    steps:\n      - uses: actions/checkout@v5\n  deploy:\n    needs: check\n    steps:\n      - run: ./deploy\n",
  },
  "a separate PR workflow": {
    "ci.yml":
      "name: CI\non:\n  pull_request:\njobs:\n  check:\n    name: Check\n    steps:\n      - uses: actions/checkout@v5\n",
    "jigo-pr.yml": PR_WORKFLOW,
  },
  "a lone PR workflow under another file name": { "pull-request.yml": PR_WORKFLOW },
};

function syncedJobs(t, workflows) {
  const s = sandbox(t);
  const dir = join(s.root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(workflows)) writeFileSync(join(dir, name), text);
  const { retired } = configureIn(s, "plain");
  return { s, dir, retired, ...parse(readFileSync(join(dir, "ci.yml"), "utf8")) };
}

for (const [shape, workflows] of Object.entries(SYNCED)) {
  test(`syncs ${shape} to the CI contract once`, (t) => {
    const { s, dir } = syncedJobs(t, workflows);
    deepEqual(ciProblems(s.root), []);
    deepEqual(readdirSync(dir), ["ci.yml"]);
    const once = readFileSync(join(dir, "ci.yml"), "utf8");
    equal(once.match(/jigo@\S+ pr\n/g)?.length, 1);
    equal(/actions\/(?:check-)?pr@/.test(once), false);
    equal(once.match(/actions\/leaks@/g)?.length, 1);
    deepEqual(configureIn(s, "plain").retired, []);
    equal(readFileSync(join(dir, "ci.yml"), "utf8"), once);
  });
}

for (const shape of [
  "a push-only workflow with a deploy job",
  "a check group that merged PRs share with the base branch",
])
  test(`${shape} gets a check group keyed by PR number`, (t) => {
    const { jobs } = syncedJobs(t, SYNCED[shape]);
    deepEqual(jobs.check.concurrency, {
      group:
        "ci-check-${{ github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || github.ref }}",
      "cancel-in-progress": true,
    });
  });

test("a push-only deploy job never runs for the pull requests the sync adds", (t) => {
  const { jobs } = syncedJobs(t, SYNCED["a push-only workflow with a deploy job"]);
  equal(jobs.test.if, "github.event_name != 'pull_request'");
  equal(jobs.deploy.if, "github.event_name != 'pull_request'");
  equal(jobs.deploy.concurrency["cancel-in-progress"], false);
});

test("jobs beside the check keep their condition and skip the closed event", (t) => {
  const { jobs, retired } = syncedJobs(t, {
    "ci.yml":
      "name: CI\non:\n  pull_request:\njobs:\n  quality:\n    steps:\n      - uses: mapringg/jigo/.github/actions/check-pr@0000000\n  docs:\n    if: ${{ github.actor != 'bot' }}\n    steps:\n      - run: ./docs ${{ needs.quality.result }}\n  report:\n    needs: quality\n    steps:\n      - run: ./report ${{ needs.quality.result }}\n",
  });
  equal(jobs.docs.if, "(github.actor != 'bot') && github.event.action != 'closed'");
  equal(jobs.report.needs, "check");
  equal(jobs.report.if, undefined);
  equal(jobs.report.steps[0].run, "./report ${{ needs.check.result }}");
  deepEqual(retired, ["quality"]);
});

for (const custom of ["      - run: ./custom\n", "        with:\n          instruction-tokens: 5000\n"]) {
  test(`a PR workflow with ${custom.trim().split("\n")[0]} stays for a person to fold in`, (t) => {
    const { dir } = syncedJobs(t, {
      ...SYNCED["a separate PR workflow"],
      "jigo-pr.yml": PR_WORKFLOW + custom,
    });
    equal(readFileSync(join(dir, "jigo-pr.yml"), "utf8").endsWith(custom), true);
  });
}

test("a command that checks the PR gets the token it reads the PR with", (t) => {
  const { jobs } = syncedJobs(t, { "ci.yml": `${CANONICAL}      - run: pnpm exec jigo pr\n` });
  deepEqual(jobs.check.steps.at(-1), { run: "pnpm exec jigo pr", env: { GITHUB_TOKEN: "${{ github.token }}" } });
});

test("a repo with package.json installs jigo before it checks the PR", (t) => {
  const steps = (lock, workflow) => {
    const { s, root, dir } = legacyApp(t);
    writeFileSync(join(root, lock), "");
    if (workflow) writeFileSync(join(dir, "ci.yml"), workflow);
    configureIn(s, "app");
    const once = readFileSync(join(dir, "ci.yml"), "utf8");
    configureIn(s, "app");
    equal(readFileSync(join(dir, "ci.yml"), "utf8"), once);
    deepEqual(ciProblems(root), []);
    return parse(once).jobs.check.steps.filter(({ uses, run }) => run || uses.startsWith("actions/setup-node@"));
  };
  const check = (command) => ({ name: "PR check", run: `${command} pr`, env: PR_ENV });
  const pnpm = [{ run: "npm install --global pnpm@12" }, { run: "pnpm install --frozen-lockfile" }];
  const agents = { run: "test -s AGENTS.md" };
  deepEqual(steps("pnpm-lock.yaml"), [agents, NODE_STEP, ...pnpm, check("pnpm exec jigo")]);
  deepEqual(steps("package-lock.json"), [agents, NODE_STEP, { run: "npm ci" }, check("npx jigo")]);
  const install = { run: "pnpm install --frozen-lockfile" };
  const lint = { run: "pnpm lint" };
  const existing = `${CANONICAL}      - run: ${install.run}\n      - run: ${lint.run}\n`;
  deepEqual(steps("pnpm-lock.yaml", existing), [install, check("pnpm exec jigo"), lint]);
  const partial = existing.replace(
    "--frozen-lockfile\n",
    "--frozen-lockfile\n        if: github.event_name == 'push'\n",
  );
  deepEqual(steps("pnpm-lock.yaml", partial).slice(0, 4), [NODE_STEP, ...pnpm, check("pnpm exec jigo")]);
});

test("the removed pr action becomes the command with its condition, token and budget", (t) => {
  const { jobs } = syncedJobs(t, {
    "ci.yml": `${CANONICAL}      - uses: mapringg/jigo/.github/actions/pr@v2.12.1
        if: "!github.event.pull_request.head.repo.fork"
        with:
          token: \${{ secrets.READER }}
          instruction-tokens: 5000
`,
  });
  deepEqual(jobs.check.steps.at(-1), {
    ...NPX_STEP,
    if: "!github.event.pull_request.head.repo.fork",
    env: { GITHUB_TOKEN: "${{ secrets.READER }}", JIGO_INSTRUCTION_TOKENS: "5000" },
  });
});

test("rerunning the setup moves the one-off jigo to the current release", (t) => {
  const { jobs } = syncedJobs(t, {
    "ci.yml": `${CANONICAL}      - run: npx --yes @mapringg/jigo@1.0.0 pr\n        env:\n          GH_TOKEN: x\n`,
  });
  deepEqual(
    jobs.check.steps.filter(({ run }) => run),
    [{ run: NPX_STEP.run, env: { GH_TOKEN: "x" } }],
  );
});

test("a partial draft skip is completed and any other condition stops the sync", (t) => {
  const workflow = (condition) => ({
    "ci.yml": `on:\n  pull_request:\njobs:\n  check:\n    if: ${condition}\n    steps:\n      - uses: actions/checkout@v5\n`,
  });
  match(syncedJobs(t, workflow("${{ !github.event.pull_request.draft }}")).jobs.check.if, /action != 'closed'/);
  throws(() => syncedJobs(t, workflow("github.ref == 'refs/heads/main'")), /jobs\.check\.if/);
});

test("the sync renames pr-check.sh, repins every action and adds check.sh to its callers", (t) => {
  const { s, root, dir } = legacyApp(t);
  const stale = "0".repeat(40);
  const refs = ["setup", "leaks"].map((name) => `mapringg/jigo/.github/actions/${name}@${stale}`);
  writeFileSync(join(root, ".github", "pr-check.sh"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(
    join(dir, "ci.yml"),
    `${CANONICAL}${refs.map((ref) => `      - uses: ${ref} # v2.1.0\n`).join("")}      - run: .github/pr-check.sh\n`,
  );
  configureIn(s, "app");
  const text = readFileSync(join(dir, "ci.yml"), "utf8");
  equal(text.includes(stale), false);
  equal(text.split(`@${s.tagged[bundled]} # ${bundled}\n`).length, 4);
  match(text, /actions\/setup@.*\n {6}- name: PR check\n {8}run: pnpm exec jigo pr\n/);
  match(text, /- run: \.github\/check\.sh\n/);
  equal(existsSync(join(root, ".github", "check.sh")), true);
  deepEqual(ciProblems(root), []);
});

test("the sync drops the edited event and the reuse step, and lets the check read the PR", (t) => {
  const pinned = "0".repeat(40);
  const skip = "steps.reuse.outputs.passed != 'true'";
  const { s, dir } = syncedJobs(t, {
    "ci.yml": `${CANONICAL.replace("reopened,", "reopened, edited,").replace("jobs:", "permissions:\n  contents: read\njobs:")}      - uses: mapringg/jigo/.github/actions/leaks@${pinned}
      - uses: mapringg/jigo/.github/actions/pr@${pinned}
      - uses: mapringg/jigo/.github/actions/reuse@${pinned}
        id: reuse
      - if: ${skip}
        run: ./one
      - if: \${{ ${skip} }}
        run: ./two
      - if: github.actor != 'bot'
        run: ./three
`,
  });
  const text = readFileSync(join(dir, "ci.yml"), "utf8");
  const { on, permissions, jobs } = parse(text);
  deepEqual(on.pull_request.types, EVENTS);
  deepEqual(permissions, { contents: "read", "pull-requests": "read" });
  deepEqual(jobs.check.steps.slice(-3), [
    { run: "./one" },
    { run: "./two" },
    { if: "github.actor != 'bot'", run: "./three" },
  ]);
  equal(text.includes("reuse"), false);
  deepEqual(ciProblems(s.root), []);
  configureIn(s, "plain");
  equal(readFileSync(join(dir, "ci.yml"), "utf8"), text);
});

function pnpmApp(root, manifest) {
  const dir = join(root, ".github", "workflows");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(root, ".oxlintrc.json"), '{"extends":["./node_modules/@mapringg/standard/oxlint.json"]}\n');
  writeFileSync(join(dir, "ci.yml"), "on:\n  pull_request:\njobs:\n  check:\n    steps:\n      - run: pnpm lint\n");
  writeFileSync(join(root, "package.json"), manifest);
  writeFileSync(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
}

test("exempts jigo from the pnpm release age once, replacing the old name", (t) => {
  const s = sandbox(t);
  const { root } = s;
  pnpmApp(root, '{"devDependencies":{"@mapringg/standard":"1.0.0"}}\n');
  writeFileSync(
    join(root, "pnpm-workspace.yaml"),
    'packages:\n  - apps/*\nminimumReleaseAgeExclude:\n  - vitest@5.1.1\n  - "@mapringg/standard"\n',
  );
  configureIn(s, "app");
  const expected = 'packages:\n  - apps/*\nminimumReleaseAgeExclude:\n  - vitest@5.1.1\n  - "@mapringg/jigo"\n';
  equal(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"), expected);
  configureIn(s, "app");
  equal(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8"), expected);
});

test("pins the newest jigo release when run outside the jigo package", (t) => {
  const s = sandbox(t);
  const copy = join(s.root, "node_modules", "create-jigo");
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
  const legacy = { hooks: [{ type: "command", command: "sh -c '…' standard-ratchet SessionStart" }] };
  mkdirSync(join(s.root, ".claude"));
  writeFileSync(
    join(s.root, ".claude", "settings.json"),
    JSON.stringify({ attribution: {}, hooks: { PreToolUse: [guard], SessionStart: [legacy] } }),
  );
  configureIn(s, "app");
  const manifest = readFileSync(join(s.root, "package.json"), "utf8");
  equal(JSON.parse(manifest).scripts.prepare, "git config core.hooksPath .githooks && jigo rules");
  match(manifest, /^\{\n {2}"scripts"/);
  const claude = JSON.parse(readFileSync(join(s.root, ".claude", "settings.json"), "utf8"));
  deepEqual(claude.hooks.PreToolUse[0], guard);
  equal(JSON.stringify(claude.hooks).includes("standard-ratchet"), false);
  deepEqual(Object.keys(claude.hooks), ["PreToolUse", "SessionStart", "PostToolUse", "PostToolUseFailure", "Stop"]);
  const codex = JSON.parse(readFileSync(join(s.root, ".codex", "hooks.json"), "utf8"));
  match(codex.hooks.PreToolUse[1].matcher, /apply_patch/);
  equal(codex.hooks.Stop[0].hooks[0].command.endsWith("jigo-ratchet Stop --harness codex"), true);
  const once = ["package.json", ".claude/settings.json", ".codex/hooks.json"].map((path) =>
    readFileSync(join(s.root, path), "utf8"),
  );
  configureIn(s, "app");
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
  const pinned = { pnpm: { overrides: { "@mapringg/jigo": "2.5.0" } }, ...JSON.parse(manifest) };
  writeFileSync(join(work, "package.json"), `${JSON.stringify(pinned, null, 2)}\n`);
  writeFileSync(join(work, ".claude", "settings.json"), once[1]);
  writeFileSync(join(work, ".gitignore"), "node_modules/\n");
  const jigoDir = join(work, "node_modules", "@mapringg", "jigo");
  for (const path of [
    "bin/jigo",
    "core/cli/ratchet.sh",
    "core/cli/rules.mjs",
    "core/ratchet.mjs",
    "core/ratchet-checks.mjs",
    "core/skills.mjs",
    "ratchet/release.json",
    "ratchet/checks.mjs",
  ]) {
    mkdirSync(dirname(join(jigoDir, path)), { recursive: true });
    writeFileSync(join(jigoDir, path), readFileSync(join(import.meta.dirname, "..", path)), { mode: 0o755 });
  }
  writeFileSync(join(jigoDir, "package.json"), JSON.stringify({ name: "@mapringg/jigo", version }));
  mkdirSync(join(jigoDir, "node_modules"));
  symlinkSync(join(import.meta.dirname, "..", "node_modules", "yaml"), join(jigoDir, "node_modules", "yaml"));
  mkdirSync(join(work, "node_modules", ".bin"));
  symlinkSync(join(jigoDir, "bin", "jigo"), join(work, "node_modules", ".bin", "jigo"));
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
  match(readFileSync(join(tree, ".ratchet", "checks.yaml"), "utf8"), /id: no-oversized-agent-docs/);
  equal(readFileSync(log, "utf8"), `${tree} hook SessionStart\n`);
  equal(s.git(tree, "status", "--porcelain"), "");
  const kept = "ratchet: 1\nchecks: []\n";
  writeFileSync(join(tree, ".ratchet", "checks.yaml"), kept);
  writeFileSync(
    join(jigoDir, "package.json"),
    `${JSON.stringify({ name: "@mapringg/jigo", version: "2.5.0" }, null, 2)}\n`,
  );
  for (const remove of [() => {}, () => rmSync(join(work, "node_modules"), { recursive: true })]) {
    remove();
    const skipped = run(tree, start);
    equal(skipped.status, 0);
    match(JSON.parse(skipped.stdout).hookSpecificOutput.additionalContext, /Run pnpm install/);
    equal(readFileSync(join(tree, ".ratchet", "checks.yaml"), "utf8"), kept);
    equal(readFileSync(log, "utf8"), `${tree} hook SessionStart\n`);
  }
  const bare = join(s.root, "bare");
  mkdirSync(bare);
  s.git(bare, "init", "-q");
  const off = run(bare, start);
  equal(off.status, 0);
  match(JSON.parse(off.stdout).systemMessage, /guardrails are off/);
});

test("rerunning the setup moves an older jigo-ratchet hook to the version-checked fallback", (t) => {
  const s = sandbox(t);
  pnpmApp(s.root, `${JSON.stringify({ scripts: { lint: "oxlint", test: "node --test" } }, null, 2)}\n`);
  const old = (event) => ({
    hooks: [{ type: "command", command: `sh -c 'exec old "$@"' jigo-ratchet ${event}`, timeout: 5 }],
  });
  const guard = { matcher: "Bash", hooks: [{ type: "command", command: "node scripts/jigo-ratchet.mjs PreToolUse" }] };
  mkdirSync(join(s.root, ".claude"));
  writeFileSync(
    join(s.root, ".claude", "settings.json"),
    JSON.stringify({ hooks: { SessionStart: [old("SessionStart")], PreToolUse: [guard, old("PreToolUse")] } }),
  );
  configureIn(s, "app");
  const { hooks } = JSON.parse(readFileSync(join(s.root, ".claude", "settings.json"), "utf8"));
  const fresh = JSON.parse(readFileSync(join(s.root, ".codex", "hooks.json"), "utf8")).hooks.SessionStart[0].hooks[0];
  deepEqual(hooks.PreToolUse[0], guard);
  const command = fresh.command.replace(/ --harness codex$/, "");
  deepEqual(hooks.SessionStart[0].hooks[0], { type: "command", command, timeout: 5 });
  equal(hooks.PreToolUse[1].hooks[0].command, command.replace(/SessionStart$/, "PreToolUse"));
  match(command, /p===r\(process\.argv\[2\]\)\.version/);
});

function configureIn(s, kind) {
  const script = `import { configure } from ${JSON.stringify(setup)}; console.log(JSON.stringify(configure(${JSON.stringify(s.root)}, "${kind}")));`;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: s.env, encoding: "utf8" });
  equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("a repo without package.json gets the core layer only", (t) => {
  const s = sandbox(t);
  const { root } = s;
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  writeFileSync(
    join(root, ".github", "workflows", "ci.yml"),
    `on:\n  pull_request:\njobs:\n  check:\n    steps:\n      - uses: mapringg/standard/.github/actions/check-pr@${bundled}\n`,
  );
  deepEqual(configureIn(s, "plain"), {
    check: "Check",
    retired: ["check"],
    updateLock: false,
    scripts: [],
    layers: ["core"],
  });
  match(readFileSync(join(root, ".github", "workflows", "ci.yml"), "utf8"), /npx --yes @mapringg\/jigo@\S+ pr\n/);
  match(readFileSync(join(root, "AGENTS.md"), "utf8"), /github\.com\/mapringg\/jigo\/blob\/main/);
  for (const path of ["package.json", ".oxlintrc.json", ".claude/settings.json", ".codex/hooks.json"])
    equal(existsSync(join(root, path)), false, path);
});

test("a repo with package.json also gets the TypeScript layer", (t) => {
  const s = sandbox(t);
  const { root } = s;
  const { peerDependencies } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
  writeFileSync(
    join(root, "package.json"),
    '{\n  "scripts": {\n    "test": "node --test",\n    "lint": "eslint ."\n  }\n}\n',
  );
  deepEqual(configureIn(s, "app"), {
    check: "Check",
    retired: [],
    updateLock: true,
    scripts: ["test", "lint"],
    layers: ["core", "typescript"],
  });
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  deepEqual(manifest.devDependencies, { "@mapringg/jigo": version, ...peerDependencies });
  equal(manifest.scripts.lint, "eslint .");
  equal(manifest.scripts.prepare, "jigo rules");
  match(manifest.scripts["format:check"], /@mapringg\/jigo\/typescript\/oxfmt\.json --check$/);
  match(readFileSync(join(root, ".oxlintrc.json"), "utf8"), /@mapringg\/jigo\/typescript\/oxlint\.json/);
  match(readFileSync(join(root, ".claude", "settings.json"), "utf8"), /jigo-ratchet SessionStart/);
  match(readFileSync(join(root, ".github", "dependabot.yml"), "utf8"), /"@mapringg\/jigo"/);
  deepEqual(configureIn(s, "app"), {
    check: "Check",
    retired: [],
    updateLock: false,
    scripts: Object.keys(manifest.scripts),
    layers: ["core", "typescript"],
  });
});

test("each framework dependency adds its layer and old rule names move", (t) => {
  const s = sandbox(t);
  const { root } = s;
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ devDependencies: { "@mapringg/jigo": version } })}\n`);
  for (const [app, dep] of [
    ["web", "next"],
    ["api", "hono"],
  ]) {
    mkdirSync(join(root, "apps", app), { recursive: true });
    writeFileSync(join(root, "apps", app, "package.json"), JSON.stringify({ dependencies: { [dep]: "1.0.0" } }));
  }
  const typescript = "./node_modules/@mapringg/jigo/typescript/oxlint.json";
  writeFileSync(
    join(root, ".oxlintrc.json"),
    JSON.stringify({ extends: [typescript], rules: { "jigo/repo-shape": "off", "standard/hono": "off" } }),
  );
  deepEqual(configureIn(s, "app").layers, ["core", "typescript", "react", "next", "hono"]);
  deepEqual(JSON.parse(readFileSync(join(root, ".oxlintrc.json"), "utf8")), {
    extends: [
      typescript,
      ...["react", "next", "hono"].map((layer) => `./node_modules/@mapringg/jigo/${layer}/oxlint.json`),
    ],
    rules: { "jigo/no-stray-files": "off", "jigo/no-loose-handlers": "off" },
  });
});

test("a repo already on the web and api bundles gets no duplicate layers", (t) => {
  const s = sandbox(t);
  const { root } = s;
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ devDependencies: { "@mapringg/jigo": version } })}\n`);
  mkdirSync(join(root, "apps", "web"), { recursive: true });
  writeFileSync(
    join(root, "apps", "web", "package.json"),
    JSON.stringify({ dependencies: { next: "1.0.0", hono: "1.0.0" } }),
  );
  const extend = ["typescript", "web", "api"].map((layer) => `./node_modules/@mapringg/jigo/${layer}/oxlint.json`);
  writeFileSync(join(root, ".oxlintrc.json"), JSON.stringify({ extends: extend }));
  configureIn(s, "app");
  deepEqual(JSON.parse(readFileSync(join(root, ".oxlintrc.json"), "utf8")).extends, extend);
});

test("a React Native app without Expo adds no stack layers", (t) => {
  const s = sandbox(t);
  const { root } = s;
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ devDependencies: { "@mapringg/jigo": version } })}\n`);
  mkdirSync(join(root, "apps", "mobile"), { recursive: true });
  writeFileSync(
    join(root, "apps", "mobile", "package.json"),
    JSON.stringify({ dependencies: { react: "19.0.0", "react-native": "0.80.0" } }),
  );
  deepEqual(configureIn(s, "app").layers, ["core", "typescript"]);
});
