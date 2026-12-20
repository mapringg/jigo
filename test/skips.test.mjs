import { deepEqual, equal, match } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { skipProblems, skippableChecks } from "../core/skips.mjs";
import { initRepo } from "./git.mjs";

const SCRIPTS = { lint: "oxlint", test: "node --test" };
const rule = (spec) => {
  const [id, level = "enforce"] = spec.split(":");
  return `  - id: ${id}\n    kind: freshness\n    from: { source: "pack:jigo-checks", quote: "Run it." }\n    level: ${level}\n    when: { changed: ["**/*.ts"] }\n    require: { commands: ["pnpm ${id}"] }\n    message: "Run it."\n`;
};

function repo(t, { jigo, checks, tracked = true, scripts = SCRIPTS }) {
  const root = mkdtempSync(join(tmpdir(), "jigo-skips-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  initRepo(root);
  writeFileSync(join(root, "package.json"), `${JSON.stringify({ scripts, jigo })}\n`);
  if (checks) {
    mkdirSync(join(root, ".ratchet"));
    writeFileSync(join(root, ".ratchet", "checks.yaml"), `ratchet: 1\nchecks:\n${checks.map(rule).join("")}`);
    if (tracked) execFileSync("git", ["add", ".ratchet/checks.yaml"], { cwd: root });
  }
  return root;
}

test("only the checks whose command CI can run are skippable", () => {
  deepEqual([...skippableChecks()], ["lint-before-done", "test-before-done"]);
});

test("a tracked checks.yaml that drops a skippable check without declaring it fails", (t) => {
  const found = skipProblems(repo(t, { checks: ["test-before-done"] }));
  equal(found.length, 1);
  match(found[0], /^\.ratchet\/checks\.yaml: lint-before-done is missing; run pnpm exec jigo rules/);
});

test("a check declared in jigo.skipChecks with a reason may be missing", (t) => {
  const jigo = { skipChecks: { "lint-before-done": "CI runs pnpm lint on every PR." } };
  deepEqual(skipProblems(repo(t, { jigo, checks: ["test-before-done"] })), []);
});

test("a tracked checks.yaml that lowers a skippable check without declaring it fails", (t) => {
  const found = skipProblems(repo(t, { checks: ["lint-before-done:shadow", "test-before-done"] }));
  equal(found.length, 1);
  match(found[0], /^\.ratchet\/checks\.yaml: lint-before-done is lowered to shadow; run pnpm exec jigo rules/);
});

test("a check declared in jigo.skipChecks with a reason may be lowered", (t) => {
  const jigo = { skipChecks: { "lint-before-done": "CI runs pnpm lint on every PR." } };
  deepEqual(skipProblems(repo(t, { jigo, checks: ["lint-before-done:shadow", "test-before-done"] })), []);
});

test("skips need a reason and a skippable id", (t) => {
  const jigo = { skipChecks: { "lint-before-done": "", "navigation-before-done": "CI." } };
  const found = skipProblems(repo(t, { jigo, checks: ["test-before-done"] }));
  equal(found.length, 3, found.join("\n"));
  match(found[0], /give lint-before-done in jigo\.skipChecks a reason/);
  match(
    found[1],
    /remove navigation-before-done from jigo\.skipChecks; only .* when CI runs lint and the tests the change affects on every PR/,
  );
  match(found[2], /lint-before-done is missing/);
});

test("untracked checks and repos without lint and test scripts are left alone", (t) => {
  deepEqual(skipProblems(repo(t, { checks: [], tracked: false })), []);
  deepEqual(skipProblems(repo(t, { checks: [], scripts: { lint: "oxlint" } })), []);
  deepEqual(skipProblems(repo(t, {})), []);
});

test("a tracked checks.yaml that does not parse counts as missing both checks", (t) => {
  const root = repo(t, { checks: [] });
  writeFileSync(join(root, ".ratchet", "checks.yaml"), "checks: [\n");
  equal(skipProblems(root).filter((line) => line.includes("is missing")).length, 2);
});

test("a skipChecks value that is not an object fails", (t) => {
  match(skipProblems(repo(t, { jigo: { skipChecks: ["lint-before-done"] } }))[0], /make jigo\.skipChecks an object/);
});
