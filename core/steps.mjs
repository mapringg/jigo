import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";

import { SKILLS, appSkills } from "./app-skill.mjs";
import { listFiles } from "./files.mjs";
import { classify } from "./markdown-lines.mjs";

const RECORD = "steps.json";
const FLOW = /^features\/([^/]+\/[^/]+)(\/[^/]+)?\.md$/;

function drivingLines(text, isWhole) {
  let isDriving = isWhole;
  return classify(text.replaceAll(/<!--[^]*?-->/g, "")).flatMap((row) => {
    if (row.kind !== "prose" || !/^#{1,6} /.test(row.line)) return isDriving ? [row] : [];
    if (!isWhole && /^##? /.test(row.line)) isDriving = row.line.slice(3).trim() === "Driving it";
    return [{ line: "", kind: "prose" }];
  });
}

export function stepsIn(text, isWhole = false) {
  const steps = [];
  let isOpen = false;
  for (const { line, kind } of drivingLines(text, isWhole)) {
    const isBlank = line.trim() === "";
    const isItem = kind === "prose" && /^\s*(?:\d+[.)]|[-*+]) /.test(line);
    const isMore = steps.length > 0 && (isOpen || kind === "fence" || /^\s/.test(line));
    if (!isBlank) {
      if (isItem || !isMore) steps.push({ isItem, text: line.trim() });
      else steps.at(-1).text += ` ${line.trim()}`;
    }
    isOpen = !isBlank;
  }
  return steps.filter(({ isItem, text: step }) => isItem || !step.endsWith(":")).map(({ text: step }) => step);
}

function repoSteps(root) {
  const files = listFiles(root);
  return appSkills(root, "verify-").flatMap((name) =>
    files
      .filter((file) => file.startsWith(`${SKILLS}/${name}/features/`))
      .map((file) => ({ file, match: FLOW.exec(file.slice(`${SKILLS}/${name}/`.length)) }))
      .filter(({ match }) => match)
      .flatMap(({ file, match }) =>
        stepsIn(readFileSync(join(root, file), "utf8"), match[2] !== undefined).map((step) => ({ file, step })),
      ),
  );
}

function openReason({ evidence, skipped }, dir, used) {
  if (skipped !== undefined && evidence !== undefined) return "has both evidence and skipped; keep one";
  if (skipped !== undefined)
    return typeof skipped === "string" && skipped.trim() !== "" ? null : "needs the reason in skipped";
  if (evidence === undefined) return "is not driven yet";
  if (typeof evidence !== "string" || isAbsolute(evidence) || normalize(evidence).startsWith(".."))
    return "needs evidence as a path inside the folder";
  const path = join(realpathSync(dir), evidence);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (normalize(evidence) === RECORD || !stat?.isFile() || realpathSync(path) !== path)
    return `names ${evidence}, which is no file of its own`;
  if (stat.size === 0) return `names ${evidence}, which is empty`;
  if (used.has(stat.ino)) return `shares ${evidence} with another step; each needs its own`;
  used.add(stat.ino);
  return null;
}

export function recordSteps(root, dir) {
  const file = join(dir, RECORD);
  const before = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
  const steps = repoSteps(root).map((step) => {
    const at = before.findIndex((entry) => entry.file === step.file && entry.step === step.step);
    return { ...(at === -1 ? {} : before.splice(at, 1)[0]), ...step };
  });
  writeFileSync(file, `${JSON.stringify(steps, null, 2)}\n`);
  const used = new Set();
  const judged = steps.map((step) => ({ ...step, reason: openReason(step, dir, used) }));
  return {
    file,
    steps,
    open: judged.filter(({ reason }) => reason !== null),
    skipped: judged.filter(({ reason, skipped }) => reason === null && skipped !== undefined),
  };
}
