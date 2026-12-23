import { accessSync, constants, existsSync, lstatSync, readdirSync, readlinkSync } from "node:fs";
import { join, normalize } from "node:path";

import { classify } from "./markdown-lines.mjs";

export const SKILLS = join(".claude", "skills");
const LINK = /\]\(<?([^\s()<>#]+)(?:#[^\s()<>]*)?>?\)/g;

export const sharedSkill = (name) => join("node_modules", "@mapringg", "jigo", SKILLS, name, "SKILL.md");

function prose(text) {
  return classify(text).filter(({ kind }) => kind === "prose");
}

export function headings(text, level) {
  const marker = `${"#".repeat(level)} `;
  return prose(text)
    .map(({ line }) => line)
    .filter((line) => line.startsWith(marker))
    .map((line) => line.slice(marker.length).trim());
}

export function links(dir, text) {
  return prose(text).flatMap(({ line }) => [...line.matchAll(LINK)].map(([, target]) => normalize(join(dir, target))));
}

export function code(text) {
  const lines = classify(text);
  const prose = lines
    .filter(({ kind }) => kind === "prose")
    .map(({ line }) => line)
    .join("\n");
  const spans = [...prose.matchAll(/`([^`]+)`/g)].map(([, span]) => span.replaceAll("\n", " "));
  return [...spans, ...lines.filter(({ kind }) => kind === "fence").map(({ line }) => line)];
}

export function executable(path) {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function appSkills(root, prefix) {
  if (!existsSync(join(root, SKILLS))) return [];
  return readdirSync(join(root, SKILLS), { withFileTypes: true })
    .filter((entry) => entry.name.startsWith(prefix) && (entry.isDirectory() || entry.isSymbolicLink()))
    .map((entry) => entry.name)
    .toSorted();
}

export function hostLinkProblems(root, name) {
  return [".codex", ".gemini"].flatMap((host) => {
    const link = join(host, "skills", name);
    const stat = lstatSync(join(root, link), { throwIfNoEntry: false });
    const linked = stat?.isSymbolicLink() && readlinkSync(join(root, link)) === join("..", "..", SKILLS, name);
    return linked ? [] : [`${link}: Link it to ../../.claude/skills/${name}.`];
  });
}
