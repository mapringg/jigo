#!/usr/bin/env node
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { RATCHET_VERSION, installRatchet, jigo, run } from "../ratchet.mjs";

let Document;
let isCollection;
let parseDocument;
let visit;

const HEADER = "# Written by jigo rules from @mapringg/jigo; local edits are overwritten.\n";
const EXCLUDE = "/.ratchet/checks.yaml";
const LEGACY_EXCLUDE = "/.claude/rules/jigo-*.md";
const SKILLS = join("vendor", "pstack", "skills");
const HOSTS = [".claude", ".codex", ".gemini"];
const LEGACY_RULES = ["jigo-workflow.md", "jigo-checks.md", "standard-workflow.md", "standard-checks.md"];

function formatted(doc) {
  visit(doc, {
    Node(_, node) {
      if (isCollection(node)) node.flow = node.items.length === 0;
    },
  });
  return doc.toString({ lineWidth: 0 });
}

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
  return formatted(doc);
}

function excludePath(root) {
  const common = run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  return common && join(common, "info", "exclude");
}

function updateExclude(root, owned, wanted) {
  const path = excludePath(root);
  if (!path) return;
  const before = existsSync(path) ? readFileSync(path, "utf8") : "";
  const lines = before.split("\n").filter((line) => !owned.includes(line));
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  lines.push(...wanted);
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
  ({ Document, isCollection, parseDocument, visit } = await import("yaml"));
  const shipped = shippedChecks(root);
  const path = join(root, ".ratchet", "checks.yaml");
  const existing = existsSync(path) ? readFileSync(path, "utf8") : null;
  const tracked = run("git", ["ls-files", "--error-unmatch", ".ratchet/checks.yaml"], root) !== null;
  const generated = !tracked && (existing === null || existing.startsWith(HEADER));
  const text = generated
    ? HEADER + formatted(new Document({ ratchet: 1, checks: shipped }))
    : mergedChecks(existing ?? "", shipped);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  updateExclude(root, [LEGACY_EXCLUDE, EXCLUDE], generated ? [EXCLUDE] : []);
  removeLegacyRules(root);
}

function copySkills(root) {
  const source = join(jigo, SKILLS);
  const names = readdirSync(source);
  const owned = HOSTS.flatMap((host) => names.map((name) => `/${host}/skills/${name}`));
  const path = excludePath(root);
  const excluded = path && existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const ours = (entry) => excluded.includes(entry) || !existsSync(join(root, entry));
  const managed = [];
  for (const name of names) {
    const copy = `/.claude/skills/${name}`;
    if (!ours(copy)) continue;
    rmSync(join(root, copy), { recursive: true, force: true });
    cpSync(join(source, name), join(root, copy), { recursive: true });
    managed.push(copy);
    for (const host of HOSTS.slice(1)) {
      const link = `/${host}/skills/${name}`;
      if (!ours(link)) continue;
      rmSync(join(root, link), { recursive: true, force: true });
      mkdirSync(dirname(join(root, link)), { recursive: true });
      symlinkSync(join("..", "..", ".claude", "skills", name), join(root, link));
      managed.push(link);
    }
  }
  updateExclude(root, owned, managed);
}

const root = run("git", ["rev-parse", "--show-toplevel"], process.cwd());
const copyOnly = process.argv.includes("--copy");
if (root && (copyOnly || !process.env.CI)) {
  try {
    if (realpathSync(root) !== realpathSync(jigo)) await writeChecks(root);
  } catch (error) {
    warn(`could not write the agent guardrails: ${error.message}`);
  }
  try {
    if (realpathSync(root) !== realpathSync(jigo)) copySkills(root);
  } catch (error) {
    warn(`could not copy the verification skills: ${error.message}`);
  }
  if (!copyOnly)
    try {
      await installRatchet();
    } catch (error) {
      warn(`could not install Ratchet ${RATCHET_VERSION} (${error.message}); agent guardrails stay off.`);
    }
}
