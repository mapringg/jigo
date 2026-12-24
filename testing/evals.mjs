import { randomInt } from "node:crypto";
import { writeSync } from "node:fs";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { isText } from "../core/eval-data.mjs";
import { CONFIRM_LIMIT, broken, compared, fellBeyondChance, isLower } from "./evals-compare.mjs";
import { approve, openEval, saveRun } from "./evals-files.mjs";
import { repeatNotice, report } from "./evals-report.mjs";

const MIN_TRIALS = 3;
const RUNS_AT_ONCE = 5;
const TIME_LIMIT_MS = 600_000;
const LONGEST_TIMER_MS = 2 ** 31 - 1;
const STOP_GRACE_MS = 2_000;
const ROUNDING = 1e-9;
class Stop extends Error {}
const PREFERRED = { candidate: 1, same: 0.5, baseline: 0 };

function checkSettings({ model, trials, budget, timeLimitMs = TIME_LIMIT_MS, baseline }) {
  for (const [name, value] of [["model", model], ...(baseline ? [["baseline.model", baseline.model]] : [])])
    if (!isText(value)) throw new Error(`Set ${name} to the name of the model that answers, as text.`);
  if (!Number.isInteger(trials) || trials < MIN_TRIALS)
    throw new Error(
      `Set trials to a whole number from ${MIN_TRIALS}, because fewer cannot tell a real loss from luck.`,
    );
  if (!Number.isFinite(budget) || budget <= 0)
    throw new Error("Set budget to the most this run may spend, in the unit your tasks pass to spend().");
  if (!(timeLimitMs > 0 && timeLimitMs <= LONGEST_TIMER_MS))
    throw new Error(`Set timeLimitMs to a number from 1 to ${LONGEST_TIMER_MS}.`);
}

function wallet(budget) {
  const stop = new AbortController();
  let spent = 0;
  const spentOn = new Map();
  return {
    calls: new Set(),
    stop: stop.signal,
    spent: () => spent,
    spentOn: (questions) => questions.reduce((sum, { id }) => sum + (spentOn.get(id) ?? 0), 0),
    canPay: (cost) => spent + cost <= budget * (1 + ROUNDING),
    pay(cost, id) {
      if (!Number.isFinite(cost) || cost < 0) throw new Error(`spend() got ${cost}, not a cost of 0 or more`);
      spent += cost;
      spentOn.set(id, (spentOn.get(id) ?? 0) + cost);
      if (spent > budget * (1 + ROUNDING)) stop.abort(new Stop("The run reached its spending limit"));
    },
  };
}

function whenAborted(signal) {
  return new Promise((_, reject) => {
    const fail = () => reject(signal.reason);
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail, { once: true });
  });
}

async function paid(what, money, signal, call) {
  signal.throwIfAborted();
  let hasReported = false;
  const spend = (cost) => {
    money.pay(cost);
    hasReported = true;
  };
  const answer = call({ signal, spend });
  money.calls.add(answer);
  const close = () => money.calls.delete(answer);
  Promise.resolve(answer).then(close, close);
  const value = await answer;
  if (!hasReported) throw new Error(`The ${what} reported no cost; call spend() after each model call`);
  return value;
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

async function scoreOf(judge, question, answer, money, signal) {
  const score = await paid("judge", money, signal, (run) => judge(question, answer, run));
  if (!(Number.isFinite(score) && score >= 0 && score <= 1))
    throw new Error(`The judge gave ${score}, not a number from 0 to 1`);
  return score;
}

async function winnerOf(judge, question, answers, money, signal) {
  const order = randomInt(2) === 0 ? ["candidate", "baseline"] : ["baseline", "candidate"];
  const pair = { first: answers[order[0]], second: answers[order[1]] };
  const choice = await paid("judge", money, signal, (run) => judge(question, pair, run));
  const winner = new Map([
    ["first", order[0]],
    ["second", order[1]],
    ["same", "same"],
  ]).get(choice);
  if (!winner) throw new Error(`The judge gave ${choice}, not first, second or same`);
  return winner;
}

async function fillTrial(trial, suite, item, money, signal) {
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

const reasonFor = (error) => (error instanceof Error && error.message ? error.message : `It crashed: ${String(error)}`);

async function runTrial(suite, { id, item }, money) {
  const purse = { ...money, pay: (cost) => money.pay(cost, id) };
  const limit = suite.timeLimitMs ?? TIME_LIMIT_MS;
  const trial = {};
  const late = new Stop("It did not finish in time");
  const clock = new AbortController();
  const signal = AbortSignal.any([clock.signal, money.stop]);
  const started = performance.now();
  const timer = setTimeout(() => clock.abort(late), limit);
  try {
    await Promise.race([fillTrial(trial, suite, item, purse, signal), whenAborted(signal)]);
    signal.throwIfAborted();
    if (performance.now() - started > limit) throw late;
    return trial;
  } catch (error) {
    return money.stop.aborted ? null : { ...trial, passed: false, failure: reasonFor(error) };
  } finally {
    clearTimeout(timer);
    clock.abort(new Stop("This trial is over"));
  }
}

async function runAll(suite, run, questions, money) {
  const results = [];
  const waiting = questions
    .flatMap((question) => {
      const before = run.planned[question.id] ?? 0;
      run.planned[question.id] = before + suite.trials;
      return Array.from({ length: suite.trials }, (_, index) => ({ question, trial: before + index + 1 }));
    })
    .values();
  const worker = async () => {
    for (const { question, trial } of waiting) {
      if (money.stop.aborted) return;
      const result = await runTrial(suite, question, money);
      if (result) results.push({ id: question.id, hash: question.hash, trial, ...result });
      if (result) run.results.push(results.at(-1));
    }
  };
  await Promise.all(Array.from({ length: RUNS_AT_ONCE }, worker));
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

async function endLeftovers(calls) {
  if (calls.size === 0) return;
  let timer;
  const grace = new Promise((resolve) => {
    timer = setTimeout(resolve, STOP_GRACE_MS);
  });
  await Promise.race([Promise.allSettled(calls), grace]);
  clearTimeout(timer);
  if (calls.size === 0) return;
  await new Promise((resolve) => {
    process.stdout.write(`${calls.size} calls ignored the signal to stop, so this command ends them now.\n`, resolve);
  });
  process.exit(1);
}

function ignoreStopped(error) {
  if ([error, error?.cause].some((item) => item instanceof Stop) || error?.name === "AbortError") return;
  throw error;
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
    options: { only: { type: "string" }, changed: { type: "boolean" }, approve: { type: "string" } },
  });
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
  const picked = chosen(questions, values, approvedModel === suite.model);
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
