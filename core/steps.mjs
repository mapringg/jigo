import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, normalize } from "node:path";

import { SKILLS, appSkills } from "./app-skill.mjs";
import { listFiles } from "./files.mjs";
import { classify } from "./markdown-lines.mjs";

const RECORD = "steps.json";
const FLOW = /^features\/([^/]+\/[^/]+)(\/[^/]+)?\.md$/;

function drivingLines(text, isWhole) {
  let isDriving = isWhole;
  return classify(text).filter(({ line, kind }) => {
    if (kind !== "prose" || !/^#{1,6} /.test(line)) return isDriving;
    if (!isWhole && /^##? /.test(line)) isDriving = line.slice(3).trim() === "Driving it";
    return false;
  });
}

export function stepsIn(text, isWhole = false) {
  const steps = [];
  let isOpen = false;
  for (const { line, kind } of drivingLines(text, isWhole)) {
    const isBlank = line.trim() === "";
    const isItem = kind === "prose" && /^(?:\d+[.)]|[-*+]) /.test(line);
    const isMore = steps.length > 0 && (isOpen || kind === "fence" || /^\s/.test(line));
    if (!isBlank) {
      if (isItem || !isMore) steps.push(line.trim());
      else steps[steps.length - 1] += ` ${line.trim()}`;
    }
    isOpen = !isBlank;
  }
  return steps.filter((step) => !step.endsWith(":"));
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
  const path = normalize(evidence);
  if (path === RECORD || !statSync(join(dir, path), { throwIfNoEntry: false })?.isFile())
    return `names ${evidence}, which does not exist`;
  if (statSync(join(dir, path)).size === 0) return `names ${evidence}, which is empty`;
  if (used.has(path)) return `shares ${evidence} with another step; each needs its own`;
  used.add(path);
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
