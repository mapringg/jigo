import { deepEqual, equal, match } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { ciProblems } from "../core/ci.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const CI = `name: CI
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, closed]
concurrency:
  group: ci-\${{ github.event.pull_request.number || github.run_id }}
  cancel-in-progress: true
jobs:
  check:
    name: Check
    if: github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.event.action != 'closed')
    steps:
      - uses: actions/checkout@v5
      - uses: mapringg/jigo/.github/actions/ratchet@v2.9.0
      - uses: mapringg/jigo/.github/actions/leaks@v2.2.0
`;
const DEPLOY = "  deploy:\n    concurrency:\n      group: deploy\n      cancel-in-progress: false\n";
const checkGroup = (group) =>
  CI.replace(
    "    name: Check\n",
    () => `    name: Check\n    concurrency:\n      group: ${group}\n      cancel-in-progress: true\n`,
  );

function problems(t, files) {
  return ciProblems(tree(t, files));
}

const ci = (t, text) =>
  problems(t, { ".github/workflows/ci.yml": text }).map((line) => line.replace(".github/workflows/ci.yml: ", ""));

test("jigo's own workflows and repos without workflows pass", (t) => {
  deepEqual(ciProblems(join(import.meta.dirname, "..")), []);
  deepEqual(problems(t, { "README.md": "# Repo\n" }), []);
});

test("accepts a deploy job, a wrapped condition and every way to scan for leaks", (t) => {
  const scan = "uses: mapringg/jigo/.github/actions/leaks@v2.2.0";
  const background = `${scan}\n        with: { mode: start }\n      - ${scan}\n        with: { mode: wait }`;
  for (const text of [
    CI,
    CI + DEPLOY,
    checkGroup("ci-check-${{ github.ref }}"),
    checkGroup("ci-check-${{ github.event.pull_request.number || github.ref }}") + DEPLOY,
    checkGroup("ci-check-${{ github.run_id }}") + DEPLOY,
    CI.replace(/if: (.*)/, "if: ${{ $1 }}"),
    CI.replace(scan, background),
    CI.replace(scan, "run: git archive HEAD | docker run ghcr.io/gitleaks/gitleaks"),
  ])
    deepEqual(ci(t, text), []);
});

const DRIFT = [
  ["another workflow name", CI.replace("name: CI", "name: Build"), /^Set the workflow name to CI/],
  ["another job name", CI.replace("name: Check", "name: Test"), /^Set jobs\.check\.name to Check/],
  ["another job id", CI.replace("  check:", "  test:"), /^Add a job with the id check/],
  ["missing events", CI.replace(", ready_for_review, closed", ""), /^Add ready_for_review, closed to/],
  [
    "a run for every text edit",
    CI.replace("reopened,", "reopened, edited,"),
    /^Remove edited from on\.pull_request\.types; .*must not start CI.*re-run the failed job/,
  ],
  [
    "a reuse step",
    `${CI}      - uses: mapringg/jigo/.github/actions/reuse@v2.4.2\n`,
    /^Remove the reuse step and the conditions that read its output/,
  ],
  ["no draft skip", CI.replace(/ {4}if: .*\n/, ""), /^Skip draft and closed PRs/],
  ["a looser skip", CI.replace(" == false", " == true"), /^Skip draft and closed PRs/],
  ["no concurrency", CI.replace(/concurrency:\n.*\n.*\n/, ""), /^Cancel superseded runs/],
  ["no cancelling", CI.replace("in-progress: true", "in-progress: false"), /^Cancel superseded runs/],
  ["a group that changes on merge", CI.replace(/group: .*/, "group: ci-${{ github.ref }}"), /^Cancel superseded runs/],
  ["no leak scan", CI.replace(/ {6}- uses: .*leaks.*\n/, ""), /^Scan for leaks/],
  ["a scan nobody waits for", `${CI}        with: { mode: start }\n`, /^Scan for leaks/],
  ["a deploy that gets cancelled", `${CI}  deploy:\n    steps: []\n`, /^Let a running deploy finish/],
  ["pushes that kill a deploy", (CI + DEPLOY).replace("github.run_id", "github.ref"), /^Keep a newer push from/],
  [
    "merged PR runs that kill a deploy",
    checkGroup("ci-check-${{ github.ref }}") + DEPLOY,
    /^Keep a run for a merged PR/,
  ],
  [
    "a shorthand check group on the branch",
    CI.replace("    name: Check\n", "    name: Check\n    concurrency: ci-check-${{ github.ref }}\n") + DEPLOY,
    /^Keep a run for a merged PR/,
  ],
];

for (const [name, text, expected] of DRIFT)
  test(`reports ${name}`, (t) => {
    const found = ci(t, text);
    equal(found.length, 1, found.join("\n"));
    match(found[0], expected);
  });

test("requires the Ratchet step only in a repo that tracks .ratchet/", (t) => {
  const bare = CI.replace(/ {6}- uses: .*ratchet.*\n/, "");
  deepEqual(ci(t, bare), []);
  const found = problems(t, { ".github/workflows/ci.yml": bare, ".ratchet/checks.yaml": "ratchet: 1\nchecks: []\n" });
  equal(found.length, 1, found.join("\n"));
  match(found[0], /ci\.yml: Lint the agent guidance/);
  const repo = tree(t, { ".github/workflows/ci.yml": bare, ".ratchet/checks.yaml": "ratchet: 1\nchecks: []\n" });
  const git = (...args) => spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  git("init", "-q");
  git("add", ".github");
  deepEqual(ciProblems(repo), []);
  git("add", ".ratchet");
  equal(ciProblems(repo).length, 1);
});

test("reports a missing ci.yml, invalid YAML, duplicate PR workflows and old scripts", (t) => {
  const found = problems(t, {
    ".githooks/pre-push": "",
    ".github/pr-check.sh": "",
    ".github/workflows/broken.yml": "a: [\n",
    ".github/workflows/deploy.yml": "name: Deploy\non: push\n",
    ".github/workflows/lint.yml": "jobs:\n  a:\n    steps:\n      - run: pnpm exec jigo pr\n",
    ".github/workflows/pr-description.yml": "name: PR\n",
  }).map((line) => line.split(":")[0]);
  deepEqual(found, [
    ".github/workflows/ci.yml",
    ".github/workflows/broken.yml",
    ".github/workflows/lint.yml",
    ".github/workflows/pr-description.yml",
    ".githooks/pre-push",
    ".github/pr-check.sh",
  ]);
});

test("rejects text edit triggers in every workflow but leaves other edited events alone", (t) => {
  const on = (trigger) => `on:\n  ${trigger}:\n    types: [edited]\n`;
  const found = problems(t, {
    ".github/workflows/ci.yml": CI,
    ".github/workflows/issues.yml": on("issues"),
    ".github/workflows/labels.yml": on("pull_request_target"),
  });
  equal(found.length, 1, found.join("\n"));
  match(found[0], /labels\.yml: Remove edited from on\.pull_request_target\.types/);
});

test("jigo check and jigo pr both report CI drift", (t) => {
  const root = mkdtempSync(join(tmpdir(), "jigo-ci-cli-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initRepo(root);
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(root, ".github/workflows/deploy.yml"), "on: push\n");
  writeFileSync(join(root, "event.json"), '{"pull_request":{"title":"","body":"","user":{},"base":{},"head":{}}}');
  for (const command of ["check", "pr"]) {
    const { stderr } = spawnSync(join(import.meta.dirname, "../bin/jigo"), [command], {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        JIGO_INSTRUCTION_TOKENS: "none",
        GITHUB_API_URL: "http://127.0.0.1:1",
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_EVENT_PATH: join(root, "event.json"),
      },
    });
    match(stderr, /ci\.yml: Add the CI workflow/, command);
  }
});
