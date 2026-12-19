import { readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

import { parse } from "yaml";

import { listFiles } from "../../core/files.mjs";
import { classify } from "../../core/markdown-lines.mjs";
import { usedLinks } from "../../core/markdown-links.mjs";
import { enforcedChecks } from "../../core/ratchet-checks.mjs";
import { addFindings, cachedScan, repoRule } from "./paths.mjs";

const CODE = /\.[cm]?[jt]sx?$/;
const INSTRUCTIONS = /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/;
const SKILL_FILE = /^(?:.*\/)?skills\/([^/]+)\/(.+\.md)$/;
const INSTRUCTION_BYTES = 1000;
const SKILL_BYTES = 6000;
const SPAN = /`([^`\n]+)`/g;
const BEGIN = /^<!-- BEGIN:([\w-]+) -->$/;
const SCHEME = /^[a-z][\w+.-]*:/i;

function words(text) {
  const plain = text.toLowerCase().replaceAll(/[.,;:!?)]+(?=\s|$)/g, "");
  return ` ${plain.replaceAll(/[^\w:./@-]+/g, " ").trim()} `;
}

function restatements(checks) {
  const phrases = [];
  for (const check of checks) {
    if (typeof check?.id !== "string") continue;
    const { id, kind, from, require } = check;
    const commands = kind === "freshness" && Array.isArray(require?.commands) ? require.commands : [];
    for (const command of commands)
      if (typeof command === "string" && command.trim()) phrases.push({ id, command: command.trim() });
    if (kind !== "freshness" && typeof from?.quote === "string" && from.quote.trim())
      phrases.push({ id, quote: words(from.quote) });
  }
  return phrases;
}

function bareAt(rest) {
  if (/^[\w:@/-]|^\.\S/.test(rest)) return false;
  if (/^[.,;:!?)]/.test(rest)) return true;
  const token = rest.trim().split(/\s+/)[0];
  if (/^\.{1,2}$/.test(token)) return false;
  return !/^-|[/=.]/.test(token.replace(/[.,;:!?)]+$/, ""));
}

function runsBare(line, command) {
  if ([...line.matchAll(SPAN)].some(([, code]) => code.trim() === command)) return true;
  const prose = line.replaceAll(SPAN, " ").toLowerCase();
  const target = command.toLowerCase();
  for (let at = prose.indexOf(target); at !== -1; at = prose.indexOf(target, at + 1)) {
    const before = prose[at - 1];
    if ((before === undefined || !/[\w:./@-]/.test(before)) && bareAt(prose.slice(at + target.length))) return true;
  }
  return false;
}

function restated(line, phrases) {
  const said = words(line);
  return phrases.find(({ command, quote }) => (command ? runsBare(line, command) : said.includes(quote)));
}

function frontmatterProblem(text, name) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  let fields = null;
  try {
    fields = match ? parse(match[1]) : null;
  } catch {}
  const description = fields?.description;
  if (fields?.name === name && typeof description === "string" && description.trim()) return [];
  return [
    `Agents never load this skill because its frontmatter lacks name: ${name} or a description. Start it with --- and those two fields.`,
  ];
}

function withoutGenerated(lines) {
  const kept = [];
  let block = null;
  for (const item of lines) {
    const begin = item.kind === "generated" ? BEGIN.exec(item.line.trim()) : null;
    if (!block && begin) block = begin[1];
    if (!block) kept.push(item);
    else if (item.line.trim() === `<!-- END:${block} -->`) block = null;
  }
  return kept;
}

function linkedFiles(texts) {
  const linked = new Set();
  for (const [rel, text] of texts) {
    const prose = classify(text).filter(({ kind }) => kind === "prose");
    for (const { path } of usedLinks(prose))
      if (path && !SCHEME.test(path)) linked.add(normalize(join(dirname(rel), path)).replaceAll("\\", "/"));
  }
  return linked;
}

function scan(root) {
  const files = listFiles(root).filter((rel) => !rel.startsWith("vendor/"));
  const lintable = files.filter((rel) => CODE.test(rel));
  const phrases = restatements(enforcedChecks(root));
  const findings = new Map();
  const docs = files.filter((rel) => INSTRUCTIONS.test(rel) || SKILL_FILE.test(rel));
  const texts = new Map(docs.map((rel) => [rel, readFileSync(join(root, rel), "utf8")]));
  const linked = linkedFiles(texts);
  for (const [rel, text] of texts) {
    const problems = [];
    const lines = classify(text).map((item, index) => ({ ...item, number: index + 1 }));
    const bytes = Buffer.byteLength(
      withoutGenerated(lines)
        .map(({ line }) => line)
        .join("\n"),
    );
    const skill = SKILL_FILE.exec(rel);
    const budget = skill ? SKILL_BYTES : INSTRUCTION_BYTES;
    if (bytes > budget)
      problems.push(
        `It is ${bytes} bytes, over the ${budget}-byte budget. Cut what lint, types or tests already enforce and keep the judgment calls.`,
      );
    if (skill?.[2] === "SKILL.md") problems.push(...frontmatterProblem(text, skill[1]));
    else if (skill && !linked.has(rel))
      problems.push("No file in its skill links to it, so agents never open it. Link it from SKILL.md or delete it.");
    for (const { line, kind, number } of lines) {
      const hit = kind === "prose" ? restated(line, phrases) : null;
      if (hit)
        problems.push(
          `Line ${number} restates the Ratchet check ${hit.id}, which already enforces it. Delete the line and keep only what no check enforces.`,
        );
    }
    addFindings(findings, lintable, rel, problems);
  }
  return findings;
}

const findingsFor = cachedScan(scan);

export default repoRule(
  "AGENTS.md, CLAUDE.md and skill files stay within a byte budget, skills register and get opened, and none restate a Ratchet check. Findings report on the nearest linted file.",
  findingsFor,
);
