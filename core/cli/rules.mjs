#!/usr/bin/env node
import { createHash } from "node:crypto";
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
import { dirname, join, relative } from "node:path";

import { CHECKS } from "../../ratchet/checks.mjs";
import { JIGO_OWN, RENAMED, RETIRED, customize, detect, manifest, toRatchet } from "../ratchet-checks.mjs";
import { RATCHET_VERSION, installRatchet, jigo, run } from "../ratchet.mjs";
import { PARITY_SKILL, RETIRED_SKILLS, SKILLS } from "../skills.mjs";

let Document;
let isCollection;
let parseDocument;
let visit;

const PACKAGE = "@mapringg/jigo";
const HEADER = "# Written by jigo rules from @mapringg/jigo; local edits are overwritten.\n";
const EXCLUDE = "/.ratchet/checks.yaml";
const LEGACY_EXCLUDE = "/.claude/rules/jigo-*.md";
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
function ours(item, shipped) {
  if (/^pack:jigo(?:-|$)/.test(source(item))) return true;
  const id = item.get("id");
  if (!RETIRED.has(id) || JIGO_OWN.has(id)) return false;
  const next = RENAMED.get(id);
  if (!next || shipped.has(next)) return true;
  warn(
    `kept ${id}; jigo renamed it to ${next}, which does not turn on in this repo. Delete ${id} once it no longer applies.`,
  );
  return false;
}

function unneeded(item) {
  const id = item.get("id");
  if (item.get("level") === "enforce")
    warn(`kept ${id}, which no longer applies to this repo. Only a person can retire it, with ratchet demote.`);
  return item;
}

function shippedChecks(root) {
  const found = detect(root);
  const doc = new Document();
  return CHECKS.filter(({ id }) => found.has(id)).map((check) =>
    doc.createNode(customize(toRatchet(check), found.get(check.id))),
  );
}

function mergedChecks(text, shipped) {
  const doc = parseDocument(text);
  if (doc.errors.length > 0) throw new Error(`.ratchet/checks.yaml does not parse: ${doc.errors[0].message}`);
  if (!doc.has("ratchet")) doc.set("ratchet", 1);
  if (!doc.get("checks")) doc.set("checks", doc.createNode([]));
  const checks = doc.get("checks");
  const left = new Map(shipped.map((item) => [item.get("id"), item]));
  const ids = new Set(left.keys());
  const own = new Set(checks.items.filter((item) => !ours(item, ids)));
  for (const item of own) left.delete(item.get("id"));
  const merged = checks.items.flatMap((item) => {
    const id = item.get("id");
    if (own.has(item)) return [item];
    if (!ids.has(id)) return RETIRED.has(id) ? [] : [unneeded(item)];
    const next = left.get(id);
    left.delete(id);
    return next ? [next] : [];
  });
  checks.items = [...merged, ...left.values()];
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

const shippedPath = (name) =>
  RETIRED_SKILLS.has(name) ? join("vendor", "pstack", "skills", name) : join(".claude", "skills", name);

const installedPath = (root) => join(root, "node_modules", PACKAGE);

const skillLink = (root, name) =>
  relative(join(root, ".claude", "skills"), join(installedPath(root), shippedPath(name)));

function installedAtRoot(root) {
  try {
    return realpathSync(installedPath(root)) === realpathSync(jigo);
  } catch {
    return false;
  }
}

function installSkill(root, name, installed) {
  const path = join(root, ".claude", "skills", name);
  if (!installed) return cpSync(join(jigo, shippedPath(name)), path, { recursive: true });
  mkdirSync(dirname(path), { recursive: true });
  symlinkSync(skillLink(root, name), path);
}

function isShippedCopy(root, name) {
  const copy = join(root, ".claude", "skills", name);
  const shipped = RETIRED_SKILLS.get(name);
  if (!shipped)
    return run("git", ["diff", "--no-index", "--quiet", join(jigo, shippedPath(name)), copy], root) !== null;
  const entries = readdirSync(copy, { recursive: true, withFileTypes: true }).filter((entry) => !entry.isDirectory());
  if (!entries.every((entry) => entry.isFile())) return false;
  const hash = createHash("sha256");
  for (const file of entries.map((entry) => relative(copy, join(entry.parentPath, entry.name))).toSorted())
    hash
      .update(`${file}\0`)
      .update(readFileSync(join(copy, file)))
      .update("\0");
  return shipped.includes(hash.digest("hex"));
}

function removeSkill(root, name, excluded) {
  const skill = join(".claude", "skills", name);
  const copy = join(root, skill);
  const entries = HOSTS.map((host) => `/${host}/skills/${name}`).filter((entry) => excluded.includes(entry));
  if (isTracked(root, skill)) return entries;
  const stat = lstatSync(copy, { throwIfNoEntry: false });
  if (stat?.isSymbolicLink()) {
    const ours = readlinkSync(copy) === skillLink(root, name);
    if (!excluded.includes(`/${skill}`) || isBehindLink(root, skill) || !ours) return [];
    rmSync(copy);
  } else if (stat) {
    if (!stat.isDirectory()) return [];
    if (!excluded.includes(`/${skill}`) || isBehindLink(root, skill) || !isShippedCopy(root, name)) return [];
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
  const isPorting = manifest(root).jigo?.parity === true;
  const wanted = isPorting ? [...SKILLS, PARITY_SKILL] : SKILLS;
  const names = [...SKILLS, PARITY_SKILL, ...RETIRED_SKILLS.keys()];
  const owned = HOSTS.flatMap((host) => names.map((name) => `/${host}/skills/${name}`));
  const path = excludePath(root);
  const excluded = path && existsSync(path) ? readFileSync(path, "utf8").split("\n") : [];
  const ours = (entry) =>
    !lstatSync(join(root, entry), { throwIfNoEntry: false }) ||
    (excluded.includes(entry) && !isTracked(root, entry.slice(1)));
  const installed = installedAtRoot(root);
  const managed = [];
  for (const name of names) {
    if (!wanted.includes(name)) {
      managed.push(...removeSkill(root, name, excluded));
      continue;
    }
    const copy = `/.claude/skills/${name}`;
    if (!ours(copy)) continue;
    rmSync(join(root, copy), { recursive: true, force: true });
    installSkill(root, name, installed);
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
    warn(`could not install the shipped skills: ${error.message}`);
  }
}

if (process.argv.includes("--list")) {
  const { ruleList } = await import("../list.mjs");
  console.log(await ruleList());
  process.exit(0);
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
