#!/usr/bin/env node
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import { SKIPPABLE_PACK, declaredSkips, honouredSkips, manifest, shippedPacks } from "../ratchet-checks.mjs";
import { RATCHET_VERSION, installRatchet, jigo, run } from "../ratchet.mjs";

let Document;
let isCollection;
let parseDocument;
let visit;

const PACKAGE = "@mapringg/jigo";
const HEADER = "# Written by jigo rules from @mapringg/jigo; local edits are overwritten.\n";
const EXCLUDE = "/.ratchet/checks.yaml";
const LEGACY_EXCLUDE = "/.claude/rules/jigo-*.md";
const SKILLS = join("vendor", "pstack", "skills");
const FORMAL_SKILLS = ["create-formal-verification-skill", "maintain-formal-verification-skill", "statechart"];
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

const source = (item) => String(item.getIn(["from", "source"]) ?? "");

function shippedChecks(root) {
  const packs = shippedPacks(root);
  const doc = parseDocument(readFileSync(join(jigo, ".ratchet", "checks.yaml"), "utf8"));
  const items = doc.get("checks").items;
  const skippable = new Set(items.filter((item) => source(item) === SKIPPABLE_PACK).map((item) => item.get("id")));
  const skipped = honouredSkips(root, skippable);
  for (const [id] of declaredSkips(root))
    if (!skipped.has(id))
      warn(`kept ${id}; jigo.skipChecks can skip only ${[...skippable].join(" and ")}, each with a reason.`);
  const reasons = declaredSkips(root);
  return items
    .filter((item) => packs.has(source(item)))
    .map((item) => (skipped.has(item.get("id")) ? shadowed(doc, item, reasons.get(item.get("id")).trim()) : item));
}

function shadowed(doc, item, reason) {
  const copy = item.clone();
  copy.set("level", "shadow");
  const at = copy.items.findIndex((pair) => String(pair.key) === "level") + 1;
  copy.items.splice(at, 0, doc.createPair("reason", `Skipped in package.json jigo.skipChecks: ${reason}`));
  return copy;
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

function isTracked(root, path) {
  return run("git", ["ls-files", "--error-unmatch", path], root) !== null;
}

function isBehindLink(root, path) {
  const parent = join(root, dirname(path));
  return realpathSync(parent) !== parent;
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
  const tracked = isTracked(root, ".ratchet/checks.yaml");
  const generated = !tracked && (existing === null || existing.startsWith(HEADER));
  const text = generated
    ? HEADER + formatted(new Document({ ratchet: 1, checks: shipped }))
    : mergedChecks(existing ?? "", shipped);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  updateExclude(root, [LEGACY_EXCLUDE, EXCLUDE], generated ? [EXCLUDE] : []);
  removeLegacyRules(root);
}

const linkTarget = (name) => join("..", "..", ".claude", "skills", name);

function removeSkill(root, name, excluded) {
  const skill = join(".claude", "skills", name);
  const copy = join(root, skill);
  const entries = HOSTS.map((host) => `/${host}/skills/${name}`).filter((entry) => excluded.includes(entry));
  if (isTracked(root, skill)) return entries;
  if (existsSync(copy)) {
    const shipped = join(jigo, SKILLS, name);
    const copied = run("git", ["diff", "--no-index", "--quiet", shipped, copy], root) !== null;
    if (!excluded.includes(`/${skill}`) || isBehindLink(root, skill) || !copied) return [];
    rmSync(copy, { recursive: true });
  }
  for (const entry of entries) {
    const path = join(root, entry);
    const linked = lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink();
    if (!linked || readlinkSync(path) !== linkTarget(name)) continue;
    if (!isTracked(root, entry.slice(1)) && !isBehindLink(root, entry)) rmSync(path);
  }
  return entries;
}

function copySkills(root) {
  const source = join(jigo, SKILLS);
  const names = readdirSync(source);
  const owned = HOSTS.flatMap((host) => names.map((name) => `/${host}/skills/${name}`));
  const path = excludePath(root);
  const excluded = path && existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const ours = (entry) =>
    !existsSync(join(root, entry)) || (excluded.includes(entry) && !isTracked(root, entry.slice(1)));
  const formal = manifest(root).jigo?.formalVerification === true;
  const managed = [];
  for (const name of names) {
    if (!formal && FORMAL_SKILLS.includes(name)) {
      managed.push(...removeSkill(root, name, excluded));
      continue;
    }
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
      symlinkSync(linkTarget(name), join(root, link));
      managed.push(link);
    }
  }
  updateExclude(root, owned, managed);
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)/;

function compare(a, b) {
  const [x, y] = [SEMVER.exec(a).slice(1).map(Number), SEMVER.exec(b).slice(1).map(Number)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

class LockError extends Error {}

function pinsIn(lock) {
  if (lock === null || typeof lock !== "object" || Array.isArray(lock)) throw new Error("a document is not a mapping");
  return Object.values(lock.importers ?? { ".": lock }).flatMap((importer) =>
    ["dependencies", "devDependencies", "optionalDependencies"].map((field) => importer?.[field]?.[PACKAGE]),
  );
}

async function lockedPin(root) {
  let text;
  try {
    text = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new LockError(`could not read the ${PACKAGE} pin from pnpm-lock.yaml: ${error.message}`);
  }
  let entries;
  try {
    const { parseAllDocuments } = await import("yaml");
    const docs = parseAllDocuments(text);
    if (!Array.isArray(docs)) throw new Error("it is not a YAML stream");
    const error = docs.flatMap((doc) => doc.errors)[0];
    if (error) throw new Error(error.message.split("\n")[0].replace(/:$/, ""));
    const locks = docs.map((doc) => doc.toJS()).filter((lock) => lock !== null);
    if (locks.length === 0) throw new Error("it is empty");
    entries = locks.flatMap(pinsIn);
  } catch (error) {
    throw new LockError(`could not read the ${PACKAGE} pin from pnpm-lock.yaml: ${error.message}`);
  }
  const pins = entries
    .map((entry) => String((typeof entry === "object" ? entry?.version : entry) ?? ""))
    .filter((pin) => SEMVER.test(pin))
    .map((pin) => SEMVER.exec(pin)[0]);
  return pins.toSorted((a, b) => compare(b, a))[0] ?? null;
}

async function behindLock(root) {
  const { version } = JSON.parse(readFileSync(join(jigo, "package.json"), "utf8"));
  const pin = await lockedPin(root);
  if (!pin || !SEMVER.test(version) || compare(version, pin) >= 0) return false;
  warn(`kept the agent guardrails; jigo ${version} is older than the ${pin} pnpm-lock.yaml pins. Run pnpm install.`);
  return true;
}

async function copyGuardrails(root) {
  try {
    if (realpathSync(root) === realpathSync(jigo) || (await behindLock(root))) return;
  } catch (error) {
    if (error instanceof LockError) throw error;
    warn(`kept the agent guardrails: ${error.message}`);
    return;
  }
  try {
    await writeChecks(root);
  } catch (error) {
    warn(`could not write the agent guardrails: ${error.message}`);
  }
  try {
    copySkills(root);
  } catch (error) {
    warn(`could not copy the verification skills: ${error.message}`);
  }
}

const root = run("git", ["rev-parse", "--show-toplevel"], process.cwd());
const copyOnly = process.argv.includes("--copy");
if (root && (copyOnly || !process.env.CI)) {
  try {
    await copyGuardrails(root);
  } catch (error) {
    if (!(error instanceof LockError)) throw error;
    console.error(
      `jigo rules: ${error.message}. The agent guardrails were not written; fix or regenerate pnpm-lock.yaml with pnpm install.`,
    );
    process.exit(1);
  }
  if (!copyOnly)
    try {
      await installRatchet();
    } catch (error) {
      warn(`could not install Ratchet ${RATCHET_VERSION} (${error.message}); agent guardrails stay off.`);
    }
}
