#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { RATCHET_VERSION, installRatchet, jigo, run } from "../ratchet.mjs";

let Document;
let parseDocument;

const HEADER = "# Written by jigo rules from @mapringg/jigo; local edits are overwritten.\n";
const EXCLUDE = "/.ratchet/checks.yaml";
const FORMAT = { lineWidth: 0, flowCollectionPadding: true };
const LEGACY_EXCLUDE = "/.claude/rules/jigo-*.md";
const LEGACY_RULES = ["jigo-workflow.md", "jigo-checks.md", "standard-workflow.md", "standard-checks.md"];

function warn(message) {
  console.warn(`jigo rules: ${message}`);
}

function hasChecks(root) {
  try {
    const { scripts = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return Boolean(scripts.lint && scripts.test);
  } catch {
    return false;
  }
}

const source = (item) => String(item.getIn(["from", "source"]) ?? "");

function shippedChecks(root) {
  const packs = new Set(["pack:jigo-workflow", ...(hasChecks(root) ? ["pack:jigo-checks"] : [])]);
  const doc = parseDocument(readFileSync(join(jigo, ".ratchet", "checks.yaml"), "utf8"));
  return doc.get("checks").items.filter((item) => packs.has(source(item)));
}

function mergedChecks(text, shipped) {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) throw new Error(`.ratchet/checks.yaml does not parse: ${doc.errors[0].message}`);
  if (!doc.has("ratchet")) doc.set("ratchet", 1);
  if (!doc.get("checks")) doc.set("checks", doc.createNode([]));
  const checks = doc.get("checks");
  const own = checks.items.filter((item) => !source(item).startsWith("pack:jigo-"));
  const ids = new Set(own.map((item) => item.get("id")));
  checks.items = [...own, ...shipped.filter((item) => !ids.has(item.get("id")))];
  return doc.toString(FORMAT);
}

function updateExclude(root, generated) {
  const common = run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  if (!common) return;
  const path = join(common, "info", "exclude");
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = before.split("\n").filter((line) => line !== LEGACY_EXCLUDE && line !== EXCLUDE);
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  if (generated) lines.push(EXCLUDE);
  const after = lines.length > 0 ? `${lines.join("\n")}\n` : "";
  if (after === before) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, after);
}

function removeLegacyRules(root) {
  const rules = join(root, ".claude", "rules");
  for (const name of LEGACY_RULES) rmSync(join(rules, name), { force: true });
  try {
    rmdirSync(rules);
  } catch {}
}

async function writeChecks(root) {
  ({ Document, parseDocument } = await import("yaml"));
  const shipped = shippedChecks(root);
  const path = join(root, ".ratchet", "checks.yaml");
  const existing = existsSync(path) ? readFileSync(path, "utf8") : null;
  const tracked = run("git", ["ls-files", "--error-unmatch", ".ratchet/checks.yaml"], root) !== null;
  const generated = !tracked && (existing === null || existing.startsWith(HEADER));
  const text = generated
    ? HEADER + new Document({ ratchet: 1, checks: shipped }).toString(FORMAT)
    : mergedChecks(existing ?? "", shipped);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  updateExclude(root, generated);
  removeLegacyRules(root);
}

const root = run("git", ["rev-parse", "--show-toplevel"], process.cwd());
const copyOnly = process.argv.includes("--copy");
if (root && (copyOnly || !process.env.CI)) {
  try {
    if (realpathSync(root) !== realpathSync(jigo)) await writeChecks(root);
  } catch (error) {
    warn(`could not write the agent guardrails: ${error.message}`);
  }
  if (!copyOnly)
    try {
      await installRatchet();
    } catch (error) {
      warn(`could not install Ratchet ${RATCHET_VERSION} (${error.message}); agent guardrails stay off.`);
    }
}
