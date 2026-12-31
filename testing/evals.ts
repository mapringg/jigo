import { writeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  endLeftovers,
  fewAtOnce,
  ignoreStopped,
  paid,
  runTrial,
  TIME_LIMIT_MS,
  wallet,
} from "./evals-calls.ts";
import type { Money, Purse } from "./evals-calls.ts";
import {
  broken,
  compared,
  CONFIRM_LIMIT,
  fellBeyondChance,
  isLower,
} from "./evals-compare.ts";
import { isText, MIN_TRIALS } from "./evals-data.ts";
import { approve, openEval, saveRun } from "./evals-files.ts";
import { scoreOf, winnerOf } from "./evals-judge.ts";
import { repeatNotice, report } from "./evals-report.ts";
import type {
  AskedQuestion,
  EvalResult,
  EvalRun,
  EvalSuite,
  RunRecord,
  Trial,
} from "./evals-types.ts";
import { isObject } from "./values.ts";

export type {
  EvalBaseline,
  EvalFacts,
  EvalPair,
  EvalResult,
  EvalRun,
  EvalSuite,
} from "./evals-types.ts";

const LONGEST_TIMER_MS = 2 ** 31 - 1;
const PREFERRED = { candidate: 1, same: 0.5, baseline: 0 };

function checkSettings<Question, Answer>(suite: EvalSuite<Question, Answer>) {
  const { model, trials, budget, timeLimitMs = TIME_LIMIT_MS } = suite;
  const { baseline } = suite;
  for (const [name, value] of [
    ["model", model],
    ...(baseline === undefined ? [] : [["baseline.model", baseline.model]]),
  ]) {
    if (!isText(value)) {
      throw new Error(
        `Set ${name} to the name of the model that answers, as text.`,
      );
    }
  }
  const checks: unknown = suite.checks;
  if (typeof checks !== "function") {
    throw new TypeError(
      "Set checks to the facts that code can check; every eval needs them, also one with a judge.",
    );
  }
  if (!Number.isInteger(trials) || trials < MIN_TRIALS) {
    throw new Error(
      `Set trials to a whole number from ${MIN_TRIALS}, because fewer cannot tell a real loss from luck.`,
    );
  }
  if (!Number.isFinite(budget) || budget <= 0) {
    throw new Error(
      "Set budget to the most this run may spend, in the unit your tasks pass to spend().",
    );
  }
  if (!(timeLimitMs > 0 && timeLimitMs <= LONGEST_TIMER_MS)) {
    throw new Error(
      `Set timeLimitMs to a number from 1 to ${LONGEST_TIMER_MS}.`,
    );
  }
}

const jsonOf = (value: unknown): string | undefined => JSON.stringify(value);

async function answerOf<Answer>(
  what: string,
  purse: Purse,
  task: (run: EvalRun) => Promise<Answer>,
) {
  const answer = await paid(what, purse, task);
  if (
    answer === undefined ||
    answer === null ||
    (typeof answer === "string" && answer.trim() === "")
  ) {
    throw new Error(`The ${what} gave no answer`);
  }
  if (jsonOf(answer) === undefined) {
    throw new Error(`The ${what}'s answer cannot be saved as JSON`);
  }
  return answer;
}

function factsOf<Question, Answer>(
  suite: EvalSuite<Question, Answer>,
  question: Question,
  answer: Answer,
) {
  const checks = suite.checks(question, answer);
  const all = Object.entries<unknown>(isObject(checks) ? checks : {});
  if (all.length === 0) {
    throw new Error(
      "No check in code covers this question; give it at least one",
    );
  }
  const odd = all.find(([, passed]) => typeof passed !== "boolean");
  if (odd !== undefined) {
    throw new Error(
      `The check "${odd[0]}" gave ${String(odd[1])}, not true or false`,
    );
  }
  return { checks, passed: all.every(([, passed]) => passed === true) };
}

async function fillTrial<Question, Answer>(
  { suite, item }: { suite: EvalSuite<Question, Answer>; item: unknown },
  trial: Trial<Answer>,
  purse: Purse,
) {
  const question = suite.parse(item);
  const { baseline, judge } = suite;
  const [answer, other] = await Promise.all([
    answerOf("task", purse, async (run) => suite.task(question, run)),
    baseline &&
      answerOf("baseline", purse, async (run) => baseline.task(question, run)),
  ]);
  Object.assign(trial, { answer, ...factsOf(suite, question, answer) });
  if (other !== undefined) {
    trial.baseline = { answer: other, ...factsOf(suite, question, other) };
  }
  if (judge !== undefined) {
    const score = await scoreOf(judge, { question, answer }, purse);
    Object.assign(trial, { judge: score });
  }
  if (baseline === undefined || other === undefined) {
    return;
  }
  const winner = await winnerOf(
    baseline.judge,
    { question, candidate: answer, baseline: other },
    purse,
  );
  Object.assign(trial, { winner, preferred: PREFERRED[winner] });
}

const isStopped = ({ stop }: Money) => stop.aborted;

type Job<Question, Answer> = {
  readonly suite: EvalSuite<Question, Answer>;
  readonly run: RunRecord<Answer>;
  readonly money: Money;
};

async function runAll<Question, Answer>(
  { suite, run, money }: Job<Question, Answer>,
  questions: readonly AskedQuestion[],
) {
  const results: EvalResult<Answer>[] = [];
  const trials = questions.flatMap((question) => {
    const before = run.planned[question.id] ?? 0;
    run.planned[question.id] = before + suite.trials;
    return Array.from({ length: suite.trials }, (_, index) => ({
      question,
      trial: before + index + 1,
    }));
  });
  await fewAtOnce(trials, money, async ({ question, trial }) => {
    const { id, hash, item } = question;
    const filled = await runTrial<Answer>(
      money,
      { id, limit: suite.timeLimitMs },
      async (...rest) => fillTrial({ suite, item }, ...rest),
    );
    if (filled !== undefined) {
      const result = { id, hash, trial, ...filled };
      results.push(result);
      run.results.push(result);
    }
  });
  return results;
}

async function compareTwice<Question, Answer>(
  job: Job<Question, Answer>,
  questions: readonly AskedQuestion[],
) {
  const { run, money } = job;
  const first = compared(questions, await runAll(job, questions));
  const suspects = broken(first);
  run.hasFallen = fellBeyondChance(first);
  if (suspects.length === 0 && !run.hasFallen) {
    return;
  }
  if (
    isStopped(money) ||
    run.results.some(({ failure }) => failure !== undefined)
  ) {
    return;
  }
  const lower = first.filter((row) => isLower(row)).map(({ id }) => id);
  const again = questions.filter(({ id }) =>
    (run.hasFallen ? lower : suspects).includes(id),
  );
  const cost = money.spentOn(again);
  const isStarted = money.canPay(cost);
  const repeat = { questions: again.length, cost, isStarted };
  run.repeat = repeat;
  if (!isStarted) {
    return;
  }
  process.stdout.write(repeatNotice(repeat, run.budget, money.spent()));
  const second = compared(again, await runAll(job, again));
  if (isStopped(money)) {
    return;
  }
  const both = compared(questions, run.results);
  Object.assign(run, {
    isChecked: true,
    broken: broken(second).filter((id) => suspects.includes(id)),
    isWorse: run.hasFallen && fellBeyondChance(both, CONFIRM_LIMIT),
  });
}

function chosen(
  questions: readonly AskedQuestion[],
  only: string | undefined,
  isWanted: (question: AskedQuestion) => boolean,
) {
  const ids = only?.split(",");
  const unknown =
    ids?.filter((id) => !questions.some((question) => question.id === id)) ??
    [];
  if (unknown.length > 0) {
    throw new Error(
      `--only names questions that do not exist: ${unknown.join(", ")}`,
    );
  }
  const picked = questions.filter(
    (question) => (ids?.includes(question.id) ?? true) && isWanted(question),
  );
  if (picked.length === 0) {
    throw new Error(
      "Nothing to run: every question already has approved results.",
    );
  }
  return picked;
}

function placeOf(url: string) {
  const file = fileURLToPath(url);
  if (!file.endsWith(".evals.ts")) {
    throw new Error(
      "Call runEvals(import.meta.url, { ... }) from the <name>.evals.ts file.",
    );
  }
  return { name: path.basename(file, ".evals.ts"), folder: path.dirname(file) };
}

const leave = () => process.exit(130);

function saveOnExit<Answer>(run: RunRecord<Answer>, money: Money) {
  const save = () =>
    saveRun(
      Object.assign(run, {
        finishedAt: new Date().toISOString(),
        spent: money.spent(),
        isStopped: isStopped(money),
      }),
    );
  process
    .once("SIGINT", leave)
    .once("SIGTERM", leave)
    .on("unhandledRejection", ignoreStopped);
  process.once("exit", () => {
    if (run.file === undefined) {
      const { file } = save();
      writeSync(2, `The run was cut short. Results so far: ${file}\n`);
    }
  });
  return () => {
    const saved = save();
    process.off("SIGINT", leave).off("SIGTERM", leave);
    return saved;
  };
}

function failUnlessPassed() {
  const run = { hasPassed: false };
  process.once("exit", () => {
    if (!run.hasPassed && Number(process.exitCode ?? 0) === 0) {
      process.exitCode = 1;
    }
  });
  return (hasPassed: boolean) => {
    run.hasPassed = hasPassed;
  };
}

export async function runEvals<Question, Answer>(
  url: string,
  suite: EvalSuite<Question, Answer>,
): Promise<readonly EvalResult<Answer>[]> {
  const finish = failUnlessPassed();
  const { values } = parseArgs({
    options: {
      only: { type: "string" },
      changed: { type: "boolean", default: false },
      approve: { type: "string" },
      spend: { type: "boolean", default: false },
    },
  });
  const place = placeOf(url);
  if (values.approve !== undefined) {
    if (values.only !== undefined || values.changed) {
      throw new Error(
        "Use --approve alone. To approve some questions, run them with --only, then approve that file.",
      );
    }
    process.stdout.write(await approve(place, values.approve));
    finish(true);
    return [];
  }
  checkSettings(suite);
  if (!values.spend) {
    throw new Error(
      `This run costs money, up to ${suite.budget}. Start it with --spend, by hand and never in a script.`,
    );
  }
  const { name, questions, approvedModel } = await openEval(place);
  const isSameModel = approvedModel === suite.model;
  const picked = chosen(
    questions,
    values.only,
    ({ approved }) => !values.changed || approved === undefined || !isSameModel,
  );
  const money = wallet(suite.budget);
  const run: RunRecord<Answer> = {
    name,
    model: suite.model,
    baseline: suite.baseline?.model,
    budget: suite.budget,
    planned: {},
    hasFallen: false,
    isChecked: false,
    isWorse: false,
    broken: [],
    results: [],
  };
  const save = saveOnExit(run, money);
  await compareTwice({ suite, run, money }, picked);
  const saved = save();
  process.stdout.write(report(saved, picked));
  finish(
    !saved.isStopped &&
      run.repeat?.isStarted !== false &&
      !run.isWorse &&
      run.broken.length === 0 &&
      run.results.every(({ failure }) => failure === undefined),
  );
  await endLeftovers(money.calls);
  return run.results;
}
