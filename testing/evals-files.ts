import { mkdirSync, writeFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  CONFIRM_LIMIT,
  fellBeyondChance,
  isLower,
  mean,
  rate,
} from "./evals-compare.ts";
import {
  isApprovedFile,
  isQuestionFile,
  MIN_TRIALS,
  questionHash,
  questionProblems,
  shapeProblems,
} from "./evals-data.ts";
import { fallsOf, percent, totalOf } from "./evals-report.ts";
import type {
  Approved,
  AskedQuestion,
  EvalResult,
  FinishedRun,
} from "./evals-types.ts";
import { codeOf, isObject, messageOf } from "./values.ts";

const RUNS = "node_modules/.evals";

type Place = { readonly name: string; readonly folder: string };

async function readJson(file: string): Promise<unknown> {
  try {
    const value: unknown = JSON.parse(await readFile(file, "utf8"));
    return value;
  } catch (error) {
    if (codeOf(error) === "ENOENT") {
      return undefined;
    }
    throw new Error(`Cannot read ${file}: ${messageOf(error)}`, {
      cause: error,
    });
  }
}

const faultOf = (file: string, problems: readonly string[]) =>
  new Error(`${file}:\n${problems.join("\n")}`);

function withoutShortResults(approved: unknown) {
  if (!isObject(approved) || !isObject(approved.questions)) {
    return approved;
  }
  const kept = Object.entries(approved.questions).filter(
    ([, result]) => !(isObject(result) && Number(result.trials) < MIN_TRIALS),
  );
  return { ...approved, questions: Object.fromEntries(kept) };
}

async function readApproved(file: string, name: string) {
  const approved = withoutShortResults(await readJson(file));
  if (approved === undefined) {
    return undefined;
  }
  if (!isApprovedFile(approved, name)) {
    throw faultOf(file, shapeProblems(approved, name));
  }
  return approved;
}

export async function openEval({ name, folder }: Place) {
  const file = path.join(folder, "questions", `${name}.json`);
  const data = await readJson(file);
  if (!isQuestionFile(data)) {
    throw faultOf(file, questionProblems(data));
  }
  const approvedFile = path.join(folder, "approved", `${name}.json`);
  const approved = await readApproved(approvedFile, name);
  const results = new Map(Object.entries(approved?.questions ?? {}));
  const questions = data.cases.map((item): AskedQuestion => {
    const hash = questionHash(item);
    const last = results.get(item.id);
    return {
      id: item.id,
      hash,
      item,
      approved: last?.hash === hash ? last : undefined,
    };
  });
  return { name, questions, approvedFile, approvedModel: approved?.model };
}

export function saveRun(run: FinishedRun) {
  mkdirSync(RUNS, { recursive: true });
  const file = path.resolve(
    RUNS,
    `${run.name}-${run.finishedAt.replaceAll(":", "-")}.json`,
  );
  writeFileSync(file, `${JSON.stringify(run, null, 2)}\n`);
  run.file = file;
  return { ...run, file };
}

function average(
  results: readonly EvalResult<unknown>[],
  key: "judge" | "preferred",
) {
  const values = results.flatMap(({ [key]: value }) => value ?? []);
  return values.length > 0 ? { [key]: mean(values) } : {};
}

function newResult(
  run: FinishedRun,
  { id, hash }: AskedQuestion,
): Approved | undefined {
  const own = run.results.filter(
    (result) => result.id === id && result.hash === hash,
  );
  if (
    own.length === 0 ||
    own.length !== run.planned[id] ||
    own.some(({ failure }) => failure !== undefined)
  ) {
    return undefined;
  }
  return {
    hash,
    passRate: rate(own),
    trials: own.length,
    approvedAt: run.finishedAt.slice(0, 10),
    ...average(own, "judge"),
    ...average(own, "preferred"),
  };
}

const isFinishedRun = (run: unknown, name: string): run is FinishedRun =>
  isObject(run) &&
  run.name === name &&
  Array.isArray(run.results) &&
  isObject(run.planned);

export async function approve(place: Place, file: string) {
  const run = await readJson(file);
  if (run === undefined) {
    throw new Error(
      `--approve needs a results file from an earlier run; ${file} does not exist.`,
    );
  }
  if (!isFinishedRun(run, place.name)) {
    throw new Error(`${file} holds no results of ${place.name}.`);
  }
  const { questions, approvedFile, approvedModel } = await openEval(place);
  const isSameModel = approvedModel === run.model;
  const rows = questions.map((question) => {
    const { id, approved: was } = question;
    const now = newResult(run, question);
    return { id, was, now, result: now ?? (isSameModel ? was : undefined) };
  });
  const fresh = rows.flatMap(({ id, was, now }) =>
    now === undefined ? [] : [{ id, was, now }],
  );
  if (fresh.length === 0) {
    throw new Error(
      `${file} has no question that finished every trial without a failure.`,
    );
  }
  const results = rows
    .filter(({ result }) => result !== undefined)
    .map(({ id, result }) => [id, result] as const);
  const approved = {
    name: place.name,
    model: run.model,
    questions: Object.fromEntries(results),
  };
  await mkdir(path.join(place.folder, "approved"), { recursive: true });
  await writeFile(approvedFile, `${JSON.stringify(approved, null, 2)}\n`);
  const replaced = fresh.flatMap(({ id, was, now }) =>
    was === undefined ? [] : [{ id, was, now }],
  );
  const lower = replaced.filter((row) => isLower(row));
  const missing = rows.filter(({ result }) => result === undefined);
  const dropped = missing
    .filter(({ was }) => was !== undefined)
    .map(({ id }) => id);
  return [
    ...(lower.length > 0
      ? [
          `WARNING: you approved worse results for ${lower.length} of ${replaced.length} questions:`,
          ...fallsOf(lower),
          totalOf(replaced),
          ...(fellBeyondChance(
            replaced,
            run.hasFallen ? CONFIRM_LIMIT : undefined,
          )
            ? ["The total fell by more than chance explains."]
            : []),
          "Undo the change to the approved file if you did not mean this.",
          "",
        ]
      : []),
    `Approved ${fresh.length} questions in ${approvedFile}:`,
    ...fresh.map(
      ({ id, was, now }) =>
        `- ${id}: ${was === undefined ? "new" : percent(was.passRate)} → ${percent(now.passRate)}`,
    ),
    ...(dropped.length > 0
      ? [
          `Removed, because they came from ${approvedModel}: ${dropped.join(", ")}`,
        ]
      : []),
    ...(missing.length > 0
      ? [
          `Still without approved results: ${missing.map(({ id }) => id).join(", ")}`,
        ]
      : []),
    "",
  ].join("\n");
}
