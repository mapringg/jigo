import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { MIN_TRIALS, questionHash, questionProblems, shapeProblems } from "../core/eval-data.mjs";
import { CONFIRM_LIMIT, fellBeyondChance, isLower, mean, rate } from "./evals-compare.mjs";
import { fallsOf, percent, totalOf } from "./evals-report.mjs";

const RUNS = "node_modules/.evals";

export async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (cause) {
    if (cause.code === "ENOENT") return undefined;
    throw new Error(`Cannot read ${file}: ${cause.message}`, { cause });
  }
}

export function stopOn(file, problems) {
  if (problems.length > 0) throw new Error(`${file}:\n${problems.join("\n")}`);
}

function dropShortResults(approved) {
  if (!approved?.questions || Array.isArray(approved.questions)) return;
  const kept = Object.entries(approved.questions).filter(([, result]) => !(result?.trials < MIN_TRIALS));
  approved.questions = Object.fromEntries(kept);
}

export async function openEval({ name, folder }) {
  const file = join(folder, "questions", `${name}.json`);
  const data = await readJson(file);
  stopOn(file, questionProblems(data));
  const approvedFile = join(folder, "approved", `${name}.json`);
  const approved = await readJson(approvedFile);
  dropShortResults(approved);
  if (approved !== undefined) stopOn(approvedFile, shapeProblems(approved, name));
  const results = new Map(Object.entries(approved?.questions ?? {}));
  const questions = data.cases.map((item) => {
    const hash = questionHash(item);
    const last = results.get(item.id);
    return { id: item.id, hash, item, approved: last?.hash === hash ? last : undefined };
  });
  return { name, questions, approvedFile, approvedModel: approved?.model };
}

export function saveRun(run) {
  mkdirSync(RUNS, { recursive: true });
  const file = resolve(RUNS, `${run.name}-${run.finishedAt.replaceAll(":", "-")}.json`);
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  run.file = file;
}

function average(results, key) {
  const values = results.map((result) => result[key]).filter((value) => value !== undefined);
  return values.length > 0 ? { [key]: mean(values) } : {};
}

function newResult(run, { id, hash }) {
  const own = run.results.filter((result) => result.id === id && result.hash === hash);
  if (own.length === 0 || own.length !== run.planned[id] || own.some(({ failure }) => failure !== undefined))
    return undefined;
  return {
    hash,
    passRate: rate(own),
    trials: own.length,
    approvedAt: run.finishedAt.slice(0, 10),
    ...average(own, "judge"),
    ...average(own, "preferred"),
  };
}

export async function approve(place, file) {
  const run = await readJson(file);
  if (run === undefined) throw new Error(`--approve needs a results file from an earlier run; ${file} does not exist.`);
  if (run?.name !== place.name || !Array.isArray(run.results) || !run.planned)
    throw new Error(`${file} holds no results of ${place.name}.`);
  const { questions, approvedFile, approvedModel } = await openEval(place);
  const isSameModel = approvedModel === run.model;
  const rows = questions.map(({ approved: was, ...question }) => {
    const now = newResult(run, question);
    return { id: question.id, was, now, result: now ?? (isSameModel ? was : undefined) };
  });
  const fresh = rows.filter(({ now }) => now);
  if (fresh.length === 0) throw new Error(`${file} has no question that finished every trial without a failure.`);
  const results = rows.filter(({ result }) => result).map(({ id, result }) => [id, result]);
  const approved = { name: place.name, model: run.model, questions: Object.fromEntries(results) };
  await mkdir(join(place.folder, "approved"), { recursive: true });
  await writeFile(approvedFile, `${JSON.stringify(approved, null, 2)}\n`);
  const replaced = fresh.filter(({ was }) => was);
  const lower = replaced.filter((row) => isLower(row));
  const missing = rows.filter(({ result }) => !result);
  const dropped = missing.filter(({ was }) => was).map(({ id }) => id);
  return [
    ...(lower.length > 0
      ? [
          `WARNING: you approved worse results for ${lower.length} of ${replaced.length} questions:`,
          ...fallsOf(lower),
          totalOf(replaced),
          ...(fellBeyondChance(replaced, run.hasFallen ? CONFIRM_LIMIT : undefined)
            ? ["The total fell by more than chance explains."]
            : []),
          "Undo the change to the approved file if you did not mean this.",
          "",
        ]
      : []),
    `Approved ${fresh.length} questions in ${approvedFile}:`,
    ...fresh.map(({ id, was, now }) => `- ${id}: ${was ? percent(was.passRate) : "new"} → ${percent(now.passRate)}`),
    ...(dropped.length > 0 ? [`Removed, because they came from ${approvedModel}: ${dropped.join(", ")}`] : []),
    ...(missing.length > 0 ? [`Still without approved results: ${missing.map(({ id }) => id).join(", ")}`] : []),
    "",
  ].join("\n");
}
