import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listFiles } from "./files.mjs";
import { classify } from "./markdown-lines.mjs";
import { skillLinkProblems } from "./skill-links.mjs";

const TITLE = /^# [^#\s].*$/;
const HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const BULLET = /^- \S/;
const QUICK_START = "## Quick start";
const FENCE_CLOSE = /^ {0,3}(?:`{3,}|~{3,})\s*$/;
const NEXT_BLOCK = "<!-- BEGIN:nextjs-agent-rules -->";
const VISIBLE_LIMIT = 100;
const SEGMENTER = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const LINKS =
  /!?\[([^\]\n]+)\](?:\(\s*(?:<[^>\n]*>|[^\s()]*(?:\([^()\n]*\)[^\s()]*)*)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)|\[[^\]\n]*\])/g;

const CODE_SPAN = /(`+)([^\n]*?)\1/g;

function visibleLength(text) {
  const code = [];
  const prose = text
    .replace(CODE_SPAN, (_, _fence, value) => {
      code.push(value);
      return "\u0000";
    })
    .replace(LINKS, "$1")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/(\*{1,3}|_{1,3})(\S(?:.*?\S)?)\1/g, "$2");
  let index = 0;
  return Array.from(SEGMENTER.segment(prose.replaceAll("\u0000", () => code[index++]).trim())).length;
}

function checkLength(text, line, report) {
  const length = visibleLength(text);
  if (length > VISIBLE_LIMIT) report(line, "Shorten this text to 100 visible characters (currently " + length + ").");
}

function checkAgents(lines, report) {
  if (lines[0]?.line !== "# AGENTS.md") report(1, "Start with # AGENTS.md.");
  let section = null;
  for (const { line, kind, number } of lines.slice(1)) {
    if (!line.trim() || kind === "generated") continue;
    if (line === "## Rules" && section === null) {
      section = "Rules";
      continue;
    }
    if (line === "## Sources" && section !== "Sources") {
      section = "Sources";
      continue;
    }
    if (section && kind === "prose" && BULLET.test(line)) {
      checkLength(line.slice(2), number, report);
      for (const message of skillLinkProblems(line)) report(number, message);
    } else report(number, "Use ## Rules and optional ## Sources with flat, single-line bullets.");
  }
  const content = lines.slice(1).filter(({ line }) => line.trim());
  const onlyNextBlock = content[0]?.line.trim() === NEXT_BLOCK && content.every(({ kind }) => kind === "generated");
  if (!section && !onlyNextBlock) report(1, "Add ## Rules or ## Sources with a scoped instruction.");
}

const README_WORDS = 80;

export function readmeProblems(text) {
  const lines = classify(text).map((item, index) => ({ ...item, number: index + 1 }));
  const found = [];
  const report = (line, message) => found.push({ line, message });
  const blocks = [];
  for (const item of lines) {
    const last = blocks.at(-1);
    if (item.kind === "prose" && !item.line.trim()) {
      if (last && !last.closed) last.closed = true;
      continue;
    }
    const kind = item.kind === "fence" ? "fence" : HEADING.test(item.line) ? "heading" : "prose";
    if (last && !last.closed && last.kind === kind && kind !== "heading") {
      last.lines.push(item);
      if (kind === "fence" && last.lines.length > 1 && FENCE_CLOSE.test(item.line)) last.closed = true;
      continue;
    }
    blocks.push({ kind, lines: [item], closed: kind === "heading" });
  }
  const [title, overview, start, code, ...notes] = blocks;
  const at = (block) => block?.lines[0].number ?? lines.length;
  const words = text.split(/\s+/).filter(Boolean).length;
  if (
    title?.kind !== "heading" ||
    !TITLE.test(title.lines[0].line) ||
    /^# README(?:\.md)?\s*$/i.test(title.lines[0].line)
  )
    report(1, "Start with a # heading naming the project.");
  const sentence = overview?.lines.map(({ line }) => line.trim()).join(" ") ?? "";
  if (overview?.kind !== "prose" || BULLET.test(sentence) || !/^[^]*[^.]\.$/.test(sentence) || /[.!?]\s/.test(sentence))
    report(at(overview), "Describe the project in one sentence below its title.");
  if (start?.kind !== "heading" || start.lines[0].line !== QUICK_START)
    report(at(start), "Follow the description with ## Quick start.");
  if (code?.kind !== "fence") report(at(code), "Put the quick start steps in one code block under ## Quick start.");
  for (const note of notes)
    if (note.kind !== "prose" || note.lines.some(({ line }) => /^(?:[-*+]|\d+[.)])\s/.test(line)))
      report(at(note), "End with at most a short prose note; the README holds only the quick start.");
  if (words > README_WORDS) report(1, `Cut the README to ${README_WORDS} words (currently ${words}).`);
  return found;
}

export function repositoryDocProblems(root) {
  const files = listFiles(root).filter((file) => !file.startsWith("vendor/"));
  const findings = [];
  for (const required of ["README.md", "AGENTS.md"])
    if (!files.includes(required)) findings.push(required + ":1: Add this file at the repository root.");

  for (const file of files) {
    const agents = /(?:^|\/)AGENTS\.md$/.test(file);
    if (!agents && !/(?:^|\/)README\.md$/i.test(file)) continue;
    const report = (line, message) => findings.push(file + ":" + line + ": " + message);
    if (!agents && file !== "README.md") {
      report(1, "Keep the repository's README.md at the root.");
      continue;
    }
    const lines = classify(readFileSync(join(root, file), "utf8")).map((item, index) => ({
      ...item,
      number: index + 1,
    }));
    for (const { line, kind, number } of lines)
      if (kind === "prose" && line.replace(CODE_SPAN, "").includes("<!--"))
        report(number, "Remove handwritten comments and put lasting instructions under Rules.");
    if (agents) checkAgents(lines, report);
    else for (const { line, message } of readmeProblems(readFileSync(join(root, file), "utf8"))) report(line, message);
  }
  return findings;
}
