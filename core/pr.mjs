import { readFileSync } from "node:fs";

import { git } from "./git.mjs";

const TITLE_MAX = 80;
const PREFIX = /^[\w-]+(?:\([^)]*\))?!?:\s/;
const SECTIONS = ["Summary", "Evidence", "Merge Danger"];
const TICKET = /^Ticket: \S+$/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)[ \t#]*$/;
const FENCE = /^ {0,3}(?:`{3,}|~{3,})/;
const IMAGE = /!\[[^\]]*\]\([^)]+\)|<img\b/i;
const URL = /https?:\/\/[^\s"'<>()]+/g;
const ATTACHMENT = /^https:\/\/github\.com\/user-attachments\/(?:assets|files)\/[\w-]+(?:\/\S*)?$/;
const UPLOAD =
  /^https:\/\/(?:github\.com\/([\w.-]+\/[\w.-]+)\/(?:raw|blob)|raw\.githubusercontent\.com\/([\w.-]+\/[\w.-]+))\/(?:[0-9a-f]{40}|pr-evidence-assets[\w.-]*)\/pr\/(\d+)\/(?:([^/\s]+)\/)?\S+\.(?:png|jpe?g|gif|webp|mp4|webm|mov)(?:\?raw=true)?$/i;
const UI_FILE = /\.(?:tsx|jsx|vue|astro|svelte|css|scss|sass|less)$|(?:^|\/)(?:components|app|pages)\//;
const NOT_UI = /(?:^|\/)(?:app|pages)\/api\/|(?:^|\/)app\/(?:.*\/)?route\.[cm]?[jt]s$/;
const TEST_FILE = /\.(?:test|fixture)\.[^/]+$/;
const EVIDENCE_LABEL = /^\s*(?:[-*+]\s+)?(Before|After):\s*(.*)$/;
const EVIDENCE_PLACEHOLDER = /^<screenshot\/output\/(?:failing|passing) test run>$/;
const DOOR = /^\**Door:\**\s*\**(one-way|two-way)\b/im;
const BLAST = /^\**Blast Radius:\**\s*\**([^\s*]+)\**\s*$/im;
const AI_TOOL =
  /\b(?:claude|anthropic|codex|openai|antigravity|gemini|cursor|copilot|amp|ampcode|aider|devin|factory)\b|noreply@(?:anthropic|openai)\.com/i;
const AI_TRAILER = /^\s*(?:co-authored-by|assisted-by|generated-by|made-with)\s*:(.*)$/i;
const AI_GENERATED = /^[^\p{L}\p{N}`]*generated with\b(.*)$/iu;
const DEPENDABOT = /\bdependabot\[bot\]/i;

function split(lines) {
  const sections = new Map();
  let fenced = false;
  let current = null;
  for (const line of lines) {
    if (FENCE.test(line)) fenced = !fenced;
    const match = fenced ? null : HEADING.exec(line);
    if (match?.[1] === "##") {
      current = match[2];
      sections.set(current, [...(sections.get(current) ?? []), []]);
    } else if (current) sections.get(current).at(-1).push(line);
  }
  return {
    titles: [...sections.keys()],
    counts: sections,
    text: (title) => sections.get(title)?.[0]?.join("\n") ?? "",
  };
}

function templateProblems(lines, ui, pull) {
  const found = [];
  const { titles, counts, text } = split(lines);
  const start = TICKET.test(lines[0]) ? 1 : 0;
  const opening = lines.slice(start).find((line) => line.trim() !== "");
  if (opening?.trim() !== "## Summary")
    found.push("Body: start with ## Summary (after an optional Ticket: line); skip preambles.");
  const shape = SECTIONS.every((title, at) => titles[at] === title) && titles.length === SECTIONS.length;
  if (!shape || [...counts.values()].some((list) => list.length > 1))
    found.push(
      `Body: use the template's sections once each, in order: ## ${SECTIONS.join(", ## ")}. Got ${titles.length > 0 ? `## ${titles.join(", ## ")}` : "none"}.`,
    );
  const summary = text("Summary");
  if (counts.has("Summary") && !summary.split("\n").some((line) => FENCE.test(line)) && !IMAGE.test(summary))
    found.push(
      "Summary: add one visual, such as pseudocode, a call tree, a component tree, a file tree, a Mermaid diagram or a diff block.",
    );
  if (counts.has("Evidence") && !hasEvidence(text("Evidence"), (content) => /\S/.test(content), true))
    found.push("Evidence: show a Before: and an After: (screenshot, output or test).");
  else if (ui && counts.has("Evidence")) {
    const evidence = text("Evidence");
    if (!hasEvidence(evidence, (content) => uploaded(content, pull, false), false))
      found.push(
        "Evidence: this PR changes UI files, so show a screenshot or video uploaded for this PR under both Before: and After:. Upload it with gh pr create --attach or gh pr edit --attach, or drag it into the PR body on GitHub.",
      );
    else if (!hasEvidence(evidence, (content, label) => uploaded(content, pull, label === "After"), false))
      found.push(
        `Evidence: the After: upload comes from an older commit than this PR's head ${pull.head.slice(0, 7)}. Upload a new After: with gh pr edit --attach, or drag it into the PR body on GitHub.`,
      );
  }
  const danger = text("Merge Danger");
  if (counts.has("Merge Danger") && !DOOR.test(danger))
    found.push("Merge Danger: add a line **Door:** one-way or **Door:** two-way.");
  if (counts.has("Merge Danger") && !BLAST.test(danger))
    found.push("Merge Danger: add a line **Blast Radius:** <one word>, naming who or what the change can hurt.");
  return found;
}

function uploaded(content, pull, current) {
  const repository = (pull.repository ?? "").toLowerCase();
  const head = (pull.head ?? "").toLowerCase();
  return (content.match(URL) ?? []).some((url) => {
    if (ATTACHMENT.test(url)) return true;
    const match = UPLOAD.exec(url);
    if (match === null || (match[1] ?? match[2]).toLowerCase() !== repository || Number(match[3]) !== pull.number)
      return false;
    return !current || !head || match[4]?.toLowerCase() === head;
  });
}

function hasEvidence(text, proof, inFences) {
  const filled = new Set();
  let current = null;
  let fenced = false;
  for (const line of text.replaceAll(/<!--[\s\S]*?-->/g, "").split("\n")) {
    if (FENCE.test(line.trimStart())) {
      fenced = !fenced;
      continue;
    }
    const entry = fenced ? null : EVIDENCE_LABEL.exec(line.replaceAll("**", ""));
    if (entry) current = entry[1];
    const content = (entry?.[2] ?? line).trim();
    if (current && (inFences || !fenced) && proof(content, current) && !EVIDENCE_PLACEHOLDER.test(content))
      filled.add(current);
  }
  return filled.has("Before") && filled.has("After");
}

function titleProblems(title, number) {
  const found = [];
  if (PREFIX.test(title)) found.push("Title: drop the type(scope): prefix and write one plain sentence.");
  else if (!/^\p{Lu}/u.test(title)) found.push("Title: start with a capitalised verb, such as Allow, Fix or Remove.");
  if (title.endsWith(".")) found.push("Title: drop the trailing period.");
  const length = `${title} (#${number})`.length;
  if (length > TITLE_MAX)
    found.push(`Title: shorten to ${TITLE_MAX} characters including " (#${number})". It is ${length}.`);
  return found;
}

function attributions(text, skipFences) {
  const found = [];
  let fenced = false;
  for (const line of text.replaceAll("\r\n", "\n").split("\n")) {
    if (skipFences && FENCE.test(line)) fenced = !fenced;
    if (fenced) continue;
    const value = (AI_TRAILER.exec(line) ?? AI_GENERATED.exec(line))?.[1];
    if (value !== undefined && AI_TOOL.test(value) && !DEPENDABOT.test(value)) found.push(line.trim());
  }
  return found;
}

function attributionProblems(pull) {
  const found = [];
  if (pull.commits === null)
    found.push(
      "Commits: could not read this PR's commits, so the AI attribution check cannot run. Check out with fetch-depth: 0.",
    );
  for (const { sha, message } of pull.commits ?? [])
    for (const line of attributions(message ?? "", false))
      found.push(
        `Commit ${(sha ?? "").slice(0, 7)}: drop the AI attribution "${line}". Reword the commit without it and push a new commit or branch.`,
      );
  for (const line of attributions(pull.body ?? "", true))
    found.push(`Body: drop the AI attribution "${line}". Credit only the people who wrote the change.`);
  return found;
}

export function check(pull) {
  if (pull.bot) return attributionProblems(pull);
  const body = (pull.body ?? "").replaceAll("\r\n", "\n").trim();
  const ui = (pull.files ?? []).some((file) => UI_FILE.test(file) && !NOT_UI.test(file) && !TEST_FILE.test(file));
  const found = templateProblems(body.split("\n"), ui, pull);
  found.unshift(...titleProblems((pull.title ?? "").trim(), pull.number));
  if (pull.files === null)
    found.push(
      "Diff: could not list the files this PR changes, so the UI evidence check cannot run. Check out with fetch-depth: 0.",
    );
  found.push(...attributionProblems(pull));
  return found;
}

function fromHistory(...args) {
  const root = process.cwd();
  try {
    if (git(root, ["rev-parse", "--is-shallow-repository"]).trim() !== "false") return null;
    return git(root, args);
  } catch {
    return null;
  }
}

const changedFiles = (base, head) =>
  fromHistory("diff", "--name-only", "--no-renames", `${base}...${head}`)?.split("\n").filter(Boolean) ?? null;

const commitMessages = (base, head) =>
  fromHistory("log", "--format=%H%x00%B%x1e", `${base}..${head}`)
    ?.split("\x1e")
    .map((entry) => entry.replace(/^\n/, ""))
    .filter(Boolean)
    .map((entry) => {
      const [sha, message] = entry.split("\0");
      return { sha, message };
    }) ?? null;

async function currentText(repository, number) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  const response = await fetch(
    `${process.env.GITHUB_API_URL || "https://api.github.com"}/repos/${repository}/pulls/${number}`,
    {
      headers: { accept: "application/vnd.github+json", ...(token && { authorization: `Bearer ${token}` }) },
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const { title, body } = await response.json();
  return { title, body };
}

const pullOf = (eventPath) => JSON.parse(readFileSync(eventPath, "utf8")).pull_request;

export const baseOf = (eventPath) => pullOf(eventPath).base?.sha;

export async function checkEvent(eventPath) {
  const pull = pullOf(eventPath);
  let text;
  try {
    text = await currentText(pull.base?.repo?.full_name, pull.number);
  } catch (error) {
    return [
      `PR: could not read the current title and body from GitHub (${error.message}). Give the job pull-requests: read, and set GITHUB_TOKEN in the env of the step that runs jigo pr.`,
    ];
  }
  return check({
    files: changedFiles(pull.base?.sha, pull.head?.sha),
    commits: commitMessages(pull.base?.sha, pull.head?.sha),
    number: pull.number,
    head: pull.head?.sha,
    repository: pull.base?.repo?.full_name,
    ...text,
    bot: pull.user.type === "Bot",
  });
}
