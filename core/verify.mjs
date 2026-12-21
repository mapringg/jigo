import {
  accessSync,
  constants,
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  statSync,
} from "node:fs";
import { dirname, join, normalize, sep } from "node:path";

import { classify } from "./markdown-lines.mjs";

const SKILLS = join(".claude", "skills");
const SECTIONS = ["Launch", "Doctor", "Drive", "Evidence", "Cleanup"];
const FEATURE_SECTIONS = ["Sub-features", "How to get to it", "Driving it", "Gotchas"];
const COMMANDS = ["up", "doctor", "down"];
const FOLDERS = new Set(["features", "references", "scripts"]);
const LINK = /\]\(<?([^\s()<>#]+)(?:#[^\s()<>]*)?>?\)/g;

function prose(text) {
  return classify(text).filter(({ kind }) => kind === "prose");
}

function headings(text, level) {
  const marker = `${"#".repeat(level)} `;
  return prose(text)
    .map(({ line }) => line)
    .filter((line) => line.startsWith(marker))
    .map((line) => line.slice(marker.length).trim());
}

function links(dir, text) {
  return prose(text).flatMap(({ line }) => [...line.matchAll(LINK)].map(([, target]) => normalize(join(dir, target))));
}

function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function markdownFiles(root, dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath.slice(root.length + 1), entry.name));
}

function reachable(root, start) {
  const inside = `${dirname(start)}${sep}`;
  const seen = new Set();
  const queue = [start];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file) || !statSync(join(root, file), { throwIfNoEntry: false })?.isFile()) continue;
    seen.add(file);
    const targets = links(dirname(file), readFileSync(join(root, file), "utf8"));
    queue.push(...targets.filter((path) => path.startsWith(inside) && path.endsWith(".md")));
  }
  return seen;
}

function skillProblems(root, name) {
  const dir = join(SKILLS, name);
  const found = [];
  const report = (file, message) => found.push(`${file}: ${message}`);
  const skill = join(dir, "SKILL.md");
  if (!existsSync(join(root, skill))) return [`${skill}: Add the skill file.`];
  const text = readFileSync(join(root, skill), "utf8");
  const sections = headings(text, 2);
  if (sections.join("\n") !== SECTIONS.join("\n"))
    report(skill, `Use exactly ${SECTIONS.map((section) => `## ${section}`).join(", ")}, in that order.`);
  const targets = links(dir, text);
  if (!targets.includes(join(SKILLS, "verify", "SKILL.md")))
    report(skill, "Link the shared [verify](../verify/SKILL.md) skill.");
  for (const command of COMMANDS)
    if (!new RegExp(`scripts/app\\.mjs ${command}(?![\\w-])`).test(text))
      report(skill, `Show how to run \`scripts/app.mjs ${command}\`.`);
  const launcher = join(dir, "scripts", "app.mjs");
  if (!existsSync(join(root, launcher))) report(launcher, "Add the launcher with up, status, doctor and down.");
  else if (!executable(join(root, launcher))) report(launcher, "Make the launcher executable.");
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true }))
    if (entry.name !== "SKILL.md" && !FOLDERS.has(entry.name))
      report(join(dir, entry.name), "Move this into features/, references/ or scripts/.");
  const index = join(dir, "features", "index.md");
  if (!existsSync(join(root, index))) report(index, "Add the feature map index.");
  else if (!targets.includes(index)) report(skill, "Link features/index.md.");
  const linked = reachable(root, index);
  for (const file of markdownFiles(root, join(dir, "features"))) {
    if (!linked.has(file))
      report(file, "Link this file from features/index.md or from the feature file it belongs to.");
    if (file === index || dirname(file) !== join(dir, "features")) continue;
    const feature = readFileSync(join(root, file), "utf8");
    if (headings(feature, 1).length !== 1) report(file, "Start with one # title.");
    if (headings(feature, 2).join("\n") !== FEATURE_SECTIONS.join("\n"))
      report(file, `Use exactly ${FEATURE_SECTIONS.map((section) => `## ${section}`).join(", ")}, in that order.`);
  }
  for (const host of [".codex", ".gemini"]) {
    const link = join(host, "skills", name);
    const stat = lstatSync(join(root, link), { throwIfNoEntry: false });
    if (!stat?.isSymbolicLink() || readlinkSync(join(root, link)) !== join("..", "..", SKILLS, name))
      report(link, `Link it to ../../.claude/skills/${name}.`);
  }
  return found;
}

export function verifySkillProblems(root) {
  if (!existsSync(join(root, SKILLS))) return [];
  return readdirSync(join(root, SKILLS), { withFileTypes: true })
    .filter((entry) => entry.name.startsWith("verify-") && (entry.isDirectory() || entry.isSymbolicLink()))
    .map((entry) => entry.name)
    .toSorted()
    .flatMap((name) => skillProblems(root, name));
}
