import { readFileSync } from "node:fs";
import { join, normalize } from "node:path";

import { listFiles } from "../../core/files.mjs";
import { classify } from "../../core/markdown-lines.mjs";
import { enforcedChecks } from "../../core/ratchet-checks.mjs";
import { addFindings, cachedScan, repoRule } from "./paths.mjs";

const CODE = /\.[cm]?[jt]sx?$/;
const INSTRUCTIONS = /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/;
const SKILL_FILE = /^(?:.*\/)?skills\/([^/]+)\/(.+\.md)$/;
const INSTRUCTION_BYTES = 4000;
const SKILL_BYTES = 6000;
const LINK = /\]\(\s*<?([^\s)>#?]+)/g;
const SPAN = /`+/g;

function words(text) {
  const plain = text
    .toLowerCase()
    .replaceAll(SPAN, "")
    .replaceAll(/[.,;:!?)]+(?=\s|$)/g, "");
  return ` ${plain.replaceAll(/[^\w:./@-]+/g, " ").trim()} `;
}

function decoded(value) {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

function restatements(checks) {
  const phrases = [];
  for (const { id, kind, from, require } of checks) {
    if (kind === "freshness")
      for (const command of require?.commands ?? []) phrases.push({ id, phrase: words(command) });
    else if (from?.quote) phrases.push({ id, phrase: words(from.quote) });
  }
  return phrases.filter(({ phrase }) => phrase.trim());
}

function frontmatterProblem(text, name) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  const fields = match?.[1] ?? "";
  const named = new RegExp(`^name:\\s*["']?${name}["']?\\s*$`, "m").test(fields);
  if (named && /^description:\s*\S/m.test(fields)) return [];
  return [
    `Agents never load this skill because its frontmatter lacks name: ${name} or a description. Start it with --- and those two fields.`,
  ];
}

function scan(root) {
  const files = listFiles(root).filter((rel) => !rel.startsWith("vendor/"));
  const lintable = files.filter((rel) => CODE.test(rel));
  const phrases = restatements(enforcedChecks(root));
  const findings = new Map();
  const docs = files.filter((rel) => INSTRUCTIONS.test(rel) || SKILL_FILE.test(rel));
  const linked = new Set();
  const texts = new Map(docs.map((rel) => [rel, readFileSync(join(root, rel), "utf8")]));
  for (const [rel, text] of texts) {
    const dir = rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/") + 1) : "";
    for (const [, target] of text.matchAll(LINK)) linked.add(normalize(join(dir, decoded(target))));
  }
  for (const [rel, text] of texts) {
    const problems = [];
    const lines = classify(text).map((item, index) => ({ ...item, number: index + 1 }));
    const kept = lines.filter(({ kind }) => kind !== "generated");
    const bytes = Buffer.byteLength(kept.map(({ line }) => line).join("\n"));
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
      if (kind !== "prose") continue;
      const said = words(line);
      const hit = phrases.find(({ phrase }) => said.includes(phrase));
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
