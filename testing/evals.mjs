import { writeSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { MIN_TRIALS, isText } from "../core/eval-data.mjs";
import { calibrateJudge, calibrationNotice } from "./evals-calibrate.mjs";
import { TIME_LIMIT_MS, endLeftovers, fewAtOnce, ignoreStopped, paid, runTrial, wallet } from "./evals-calls.mjs";
import { CONFIRM_LIMIT, broken, compared, fellBeyondChance, isLower } from "./evals-compare.mjs";
import { approve, openEval, saveRun } from "./evals-files.mjs";
import { judgeNotice, scoreOf, tryJudge, winnerOf } from "./evals-judge.mjs";
import { repeatNotice, report } from "./evals-report.mjs";

const LONGEST_TIMER_MS = 2 ** 31 - 1;
const JUDGE_COMMANDS = [
  ["try-judge", tryJudge],
  ["calibrate-judge", calibrateJudge],
];
const PREFERRED = { candidate: 1, same: 0.5, baseline: 0 };

function checkSettings(suite) {
  const { model, checks, trials, budget, timeLimitMs = TIME_LIMIT_MS, baseline, judgeSetup, judgePassMark } = suite;
  for (const [name, value] of [["model", model], ...(baseline ? [["baseline.model", baseline.model]] : [])])
    if (!isText(value)) throw new Error(`Set ${name} to the name of the model that answers, as text.`);
  if (!(checks instanceof Function))
    throw new Error("Set checks to the facts that code can check; every eval needs them, also one with a judge.");
  if (!Number.isInteger(trials) || trials < MIN_TRIALS)
    throw new Error(
      `Set trials to a whole number from ${MIN_TRIALS}, because fewer cannot tell a real loss from luck.`,
    );
  if (!Number.isFinite(budget) || budget <= 0)
    throw new Error("Set budget to the most this run may spend, in the unit your tasks pass to spend().");
  if (judgeSetup !== undefined && !isText(judgeSetup))
    throw new Error("Set judgeSetup to the judge's model and instructions, as text.");
  if (judgePassMark !== undefined && !(judgePassMark > 0 && judgePassMark <= 1))
    throw new Error("Set judgePassMark to the lowest score that counts as a pass, above 0 and up to 1.");
  if (!(timeLimitMs > 0 && timeLimitMs <= LONGEST_TIMER_MS))
    throw new Error(`Set timeLimitMs to a number from 1 to ${LONGEST_TIMER_MS}.`);
}

async function answerOf(what, task, question, money, signal) {
  const answer = await paid(what, money, signal, (run) => task(question, run));
  if (answer === undefined || answer === null || (typeof answer === "string" && answer.trim() === ""))
    throw new Error(`The ${what} gave no answer`);
  if (JSON.stringify(answer) === undefined) throw new Error(`The ${what}'s answer cannot be saved as JSON`);
  return answer;
}

function factsOf(suite, question, answer) {
  const checks = suite.checks(question, answer);
  const all = Object.entries(checks ?? {});
  if (all.length === 0) throw new Error("No check in code covers this question; give it at least one");
  const odd = all.find(([, passed]) => passed !== true && passed !== false);
  if (odd) throw new Error(`The check "${odd[0]}" gave ${odd[1]}, not true or false`);
  return { checks, passed: all.every(([, passed]) => passed) };
}

async function fillTrial(suite, item, trial, money, signal) {
  const question = suite.parse(item);
  const { baseline } = suite;
  const [answer, other] = await Promise.all([
    answerOf("task", suite.task, question, money, signal),
    baseline && answerOf("baseline", baseline.task, question, money, signal),
  ]);
  Object.assign(trial, { answer, ...factsOf(suite, question, answer) });
  if (baseline) trial.baseline = { answer: other, ...factsOf(suite, question, other) };
  if (suite.judge) trial.judge = await scoreOf(suite.judge, question, answer, money, signal);
  if (!baseline) return;
  trial.winner = await winnerOf(baseline.judge, question, { candidate: answer, baseline: other }, money, signal);
  trial.preferred = PREFERRED[trial.winner];
}

async function runAll(suite, run, questions, money) {
  const results = [];
  const trials = questions.flatMap((question) => {
    const before = run.planned[question.id] ?? 0;
    run.planned[question.id] = before + suite.trials;
    return Array.from({ length: suite.trials }, (_, index) => ({ question, trial: before + index + 1 }));
  });
  await fewAtOnce(trials, money, async ({ question, trial }) => {
    const { id, hash, item } = question;
    const result = await runTrial(money, id, (...rest) => fillTrial(suite, item, ...rest), suite.timeLimitMs);
    if (result) results.push({ id, hash, trial, ...result });
    if (result) run.results.push(results.at(-1));
  });
  return results;
}

async function compareTwice(suite, run, questions, money) {
  const first = compared(questions, await runAll(suite, run, questions, money));
  const suspects = broken(first);
  run.hasFallen = fellBeyondChance(first);
  if (suspects.length === 0 && !run.hasFallen) return;
  if (money.stop.aborted || run.results.some(({ failure }) => failure !== undefined)) return;
  const lower = first.filter((row) => isLower(row)).map(({ id }) => id);
  const again = questions.filter(({ id }) => (run.hasFallen ? lower : suspects).includes(id));
  run.repeat = { questions: again.length, cost: money.spentOn(again), isStarted: false };
  if (!money.canPay(run.repeat.cost)) return;
  run.repeat.isStarted = true;
  process.stdout.write(repeatNotice(run, money.spent()));
  const second = compared(again, await runAll(suite, run, again, money));
  if (money.stop.aborted) return;
  run.isChecked = true;
  run.broken = broken(second).filter((id) => suspects.includes(id));
  run.isWorse = run.hasFallen && fellBeyondChance(compared(questions, run.results), CONFIRM_LIMIT);
}

function chosen(questions, { only, changed }, isSameModel) {
  const ids = only?.split(",");
  const unknown = ids?.filter((id) => !questions.some((question) => question.id === id)) ?? [];
  if (unknown.length > 0) throw new Error(`--only names questions that do not exist: ${unknown.join(", ")}`);
  const picked = questions.filter(
    ({ id, approved }) => (!ids || ids.includes(id)) && (!changed || !approved || !isSameModel),
  );
  if (picked.length === 0) throw new Error("Nothing to run: every question already has approved results.");
  return picked;
}

function nameOf(url) {
  const file = fileURLToPath(url);
  if (!file.endsWith(".evals.ts"))
    throw new Error("Call runEvals(import.meta.url, { ... }) from the <name>.evals.ts file.");
  return { name: basename(file, ".evals.ts"), folder: dirname(file) };
}

function saveOnExit(run, money) {
  const save = () => {
    if (run.file !== undefined) return;
    run.finishedAt = new Date().toISOString();
    run.spent = money.spent();
    run.isStopped = money.stop.aborted;
    saveRun(run);
  };
  const leave = () => process.exit(130);
  process.once("SIGINT", leave).once("SIGTERM", leave).on("unhandledRejection", ignoreStopped);
  process.once("exit", () => {
    if (run.file !== undefined) return;
    save();
    writeSync(2, `The run was cut short. Results so far: ${run.file}\n`);
  });
  return () => {
    save();
    process.off("SIGINT", leave).off("SIGTERM", leave);
  };
}

export async function runEvals(url, suite) {
  let hasPassed = false;
  process.once("exit", () => {
    if (!hasPassed) process.exitCode ||= 1;
  });
  const { values } = parseArgs({
    options: {
      only: { type: "string" },
      changed: { type: "boolean" },
      approve: { type: "string" },
      "try-judge": { type: "boolean" },
      "calibrate-judge": { type: "boolean" },
    },
  });
  const askJudge = JUDGE_COMMANDS.find(([option]) => values[option]);
  if (askJudge && Object.keys(values).length > 1)
    throw new Error(`Use --${askJudge[0]} alone. It asks only the judge, about everything in its file.`);
  const place = nameOf(url);
  if (values.approve !== undefined) {
    if (values.only !== undefined || values.changed)
      throw new Error("Use --approve alone. To approve some questions, run them with --only, then approve that file.");
    process.stdout.write(await approve(place, values.approve));
    hasPassed = true;
    return [];
  }
  checkSettings(suite);
  const { name, questions, approvedModel } = await openEval(place);
  if (askJudge) {
    const money = wallet(suite.budget);
    hasPassed = await askJudge[1](place, suite, questions, money);
    await endLeftovers(money.calls);
    return [];
  }
  const picked = chosen(questions, values, approvedModel === suite.model);
  process.stdout.write((await judgeNotice(place, suite)) + (await calibrationNotice(place, suite)));
  const money = wallet(suite.budget);
  const run = {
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
  await compareTwice(suite, run, picked, money);
  save();
  process.stdout.write(report(run, picked));
  hasPassed =
    !run.isStopped &&
    run.repeat?.isStarted !== false &&
    !run.isWorse &&
    run.broken.length === 0 &&
    run.results.every(({ failure }) => failure === undefined);
  await endLeftovers(money.calls);
  return run.results;
}
