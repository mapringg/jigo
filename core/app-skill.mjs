import { accessSync, constants, existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { join, normalize } from "node:path";

import { parse } from "yaml";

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

export function emptySections(text) {
  const empty = [];
  let current = null;
  for (const { line, kind } of classify(text.replaceAll(/<!--[^]*?-->/g, "")))
    if (kind === "prose" && line.startsWith("## ")) {
      current = line.slice(3).trim();
      empty.push(current);
    } else if (/[^\s#*`~-]/.test(line) && !/^(?:#{1,6} | *(?:`{3}|~{3}))/.test(line) && empty.at(-1) === current)
      empty.pop();
  return empty;
}

function frontmatterOf(text) {
  try {
    return parse(/^---\r?\n([^]*?)\r?\n---\r?\n/.exec(text)?.[1] ?? "");
  } catch {
    return null;
  }
}

export function frontmatterProblems(text, name) {
  const head = frontmatterOf(text);
  return [
    [head?.name === name, `Start with frontmatter that has name: ${name}.`],
    [
      typeof head?.description === "string" && head.description.trim() !== "",
      "Say in the frontmatter's description what the skill does and when to use it.",
    ],
  ].flatMap(([passes, message]) => (passes ? [] : [message]));
}

export function agentsLinkProblems(root, name) {
  const skill = join(SKILLS, name, "SKILL.md");
  const file = join(root, "AGENTS.md");
  if (existsSync(file) && links("", readFileSync(file, "utf8")).includes(skill)) return [];
  return [`AGENTS.md: Link [${name}](${skill}), and say when to use it, so agents find the skill.`];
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

export function filesIn(root, dir) {
  if (!existsSync(join(root, dir))) return [];
  return readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath.slice(root.length + 1), entry.name))
    .toSorted();
}

export const markdownFiles = (root, dir) => filesIn(root, dir).filter((file) => file.endsWith(".md"));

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
