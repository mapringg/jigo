import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { MIN_TRIALS, questionHash, questionProblems, shapeProblems } from "../core/eval-data.mjs";
import { mean, percent, rate } from "./evals-report.mjs";

const RUNS = "node_modules/.evals";

async function readJson(file) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (cause) {
    if (cause.code === "ENOENT") return undefined;
    throw new Error(`Cannot read ${file}: ${cause.message}`, { cause });
  }
}

function stopOn(file, problems) {
  if (problems.length > 0) throw new Error(`${file}:\n${problems.join("\n")}`);
}

export async function openEval({ name, folder }) {
  const file = join(folder, "questions", `${name}.json`);
  const data = await readJson(file);
  stopOn(file, questionProblems(data));
  const approvedFile = join(folder, "approved", `${name}.json`);
  const approved = await readJson(approvedFile);
  if (approved !== undefined) stopOn(approvedFile, shapeProblems(approved, name));
  const results = new Map(Object.entries(approved?.questions ?? {}));
  const questions = data.cases.map((item) => {
    const hash = questionHash(item);
    const last = results.get(item.id);
    return { id: item.id, hash, item, approved: last?.hash === hash ? last : undefined };
  });
  return { name, questions, approvedFile, approvedModel: approved?.model };
}

export async function saveRun(run) {
  const file = resolve(RUNS, `${run.name}-${run.finishedAt.replaceAll(":", "-")}.json`);
  await mkdir(RUNS, { recursive: true });
  await writeFile(file, `${JSON.stringify(run, null, 2)}\n`);
  return file;
}

function average(results, key) {
  const values = results.map((result) => result[key]).filter((value) => value !== undefined);
  return values.length > 0 ? { [key]: mean(values) } : {};
}

function newResult(run, { id, hash }) {
  const own = run.results.filter((result) => result.id === id && result.hash === hash);
  const isComplete = own.length >= Math.max(run.trials, MIN_TRIALS);
  if (!isComplete || own.some(({ failure }) => failure !== undefined)) return undefined;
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
  if (run?.name !== place.name || !Array.isArray(run.results))
    throw new Error(`${file} holds no results of ${place.name}.`);
  const { questions, approvedFile, approvedModel } = await openEval(place);
  const rows = questions.map((question) => ({ ...question, now: newResult(run, question) }));
  const fresh = rows.filter(({ now }) => now);
  const kept = rows.filter(({ now, approved }) => !now && approved);
  if (fresh.length === 0) throw new Error(`${file} has no question that finished every trial without a failure.`);
  if (kept.length > 0 && approvedModel !== run.model)
    throw new Error(
      `This run used ${run.model}, but the approved results of ${kept.length} other questions used ${approvedModel}. Run every question, then approve.`,
    );
  const results = rows
    .filter(({ now, approved }) => now ?? approved)
    .map(({ id, now, approved }) => [id, now ?? approved]);
  const approved = { name: place.name, model: run.model, questions: Object.fromEntries(results) };
  await mkdir(join(place.folder, "approved"), { recursive: true });
  await writeFile(approvedFile, `${JSON.stringify(approved, null, 2)}\n`);
  const missing = rows.filter(({ now, approved: last }) => !now && !last).map(({ id }) => id);
  return [
    `Approved ${fresh.length} questions in ${approvedFile}:`,
    ...fresh.map(
      ({ id, now, approved: last }) => `- ${id}: ${last ? percent(last.passRate) : "new"} → ${percent(now.passRate)}`,
    ),
    ...(missing.length > 0 ? [`Still without approved results: ${missing.join(", ")}`] : []),
    "",
  ].join("\n");
}
