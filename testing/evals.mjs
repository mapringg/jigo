import { randomInt } from "node:crypto";
import { basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { MIN_TRIALS } from "../core/eval-data.mjs";
import { approve, openEval, saveRun } from "./evals-files.mjs";
import { rate, report } from "./evals-report.mjs";

const RUNS_AT_ONCE = 5;
const TIME_LIMIT_MS = 600_000;
const LONGEST_TIMER_MS = 2 ** 31 - 1;
const STOP_GRACE_MS = 2_000;
const CLEAR_DROP = 0.5;
const ROUNDING = 1e-9;
const PREFERRED = { candidate: 1, same: 0.5, baseline: 0 };

function checkSettings({ model, trials, budget, timeLimitMs = TIME_LIMIT_MS, baseline }) {
  for (const [name, value] of [["model", model], ...(baseline ? [["baseline.model", baseline.model]] : [])])
    if (!String(value ?? "").trim()) throw new Error(`Set ${name} to the model that answers.`);
  if (!Number.isInteger(trials) || trials < MIN_TRIALS)
    throw new Error(`Set trials to a whole number from ${MIN_TRIALS}, because one answer can be luck.`);
  if (!Number.isFinite(budget) || budget <= 0)
    throw new Error("Set budget to the most this run may spend, in the unit your tasks pass to spend().");
  if (!(timeLimitMs > 0 && timeLimitMs <= LONGEST_TIMER_MS))
    throw new Error(`Set timeLimitMs to a number from 1 to ${LONGEST_TIMER_MS}.`);
}

function wallet(budget) {
  const stop = new AbortController();
  let spent = 0;
  return {
    calls: new Set(),
    stop: stop.signal,
    spent: () => spent,
    pay(cost) {
      if (!Number.isFinite(cost) || cost < 0) throw new Error(`spend() got ${cost}, not a cost of 0 or more`);
      spent += cost;
      if (spent > budget) stop.abort(new Error("The run reached its spending limit"));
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
  let hasReported = false;
  const spend = (cost) => {
    hasReported = true;
    money.pay(cost);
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

async function trialOf(suite, item, money, signal) {
  const question = suite.parse(item);
  const { baseline } = suite;
  const [answer, other] = await Promise.all([
    answerOf("task", suite.task, question, money, signal),
    baseline && answerOf("baseline", baseline.task, question, money, signal),
  ]);
  const facts = { answer, ...factsOf(suite, question, answer) };
  if (suite.judge) facts.judge = await scoreOf(suite.judge, question, answer, money, signal);
  if (!baseline) return facts;
  const winner = await winnerOf(baseline.judge, question, { candidate: answer, baseline: other }, money, signal);
  return {
    ...facts,
    winner,
    preferred: PREFERRED[winner],
    baseline: { answer: other, ...factsOf(suite, question, other) },
  };
}

const reasonFor = (error) => (error instanceof Error && error.message ? error.message : `It crashed: ${String(error)}`);

async function runTrial(suite, item, money) {
  const limit = suite.timeLimitMs ?? TIME_LIMIT_MS;
  const late = new Error("It did not finish in time");
  const clock = new AbortController();
  const signal = AbortSignal.any([clock.signal, money.stop]);
  const started = performance.now();
  const timer = setTimeout(() => clock.abort(late), limit);
  try {
    const result = await Promise.race([trialOf(suite, item, money, signal), whenAborted(signal)]);
    signal.throwIfAborted();
    if (performance.now() - started > limit) throw late;
    return result;
  } catch (error) {
    return money.stop.aborted ? null : { passed: false, failure: reasonFor(error) };
  } finally {
    clearTimeout(timer);
    clock.abort(new Error("This trial is over"));
  }
}

async function runAll(suite, questions, money, before = 0) {
  const results = [];
  const waiting = questions
    .flatMap((question) =>
      Array.from({ length: suite.trials }, (_, index) => ({ question, trial: before + index + 1 })),
    )
    .values();
  const worker = async () => {
    for (const { question, trial } of waiting) {
      if (money.stop.aborted) return;
      const result = await runTrial(suite, question.item, money);
      if (result) results.push({ id: question.id, hash: question.hash, trial, ...result });
    }
  };
  await Promise.all(Array.from({ length: RUNS_AT_ONCE }, worker));
  return results;
}

function clearlyWorse(questions, results) {
  return questions.filter(({ id, approved }) => {
    const own = results.filter((result) => result.id === id);
    return approved && own.length > 0 && approved.passRate - rate(own) >= CLEAR_DROP - ROUNDING;
  });
}

function chosen(questions, { only, changed }) {
  const ids = only?.split(",");
  const unknown = ids?.filter((id) => !questions.some((question) => question.id === id)) ?? [];
  if (unknown.length > 0) throw new Error(`--only names questions that do not exist: ${unknown.join(", ")}`);
  const picked = questions.filter(({ id, approved }) => (!ids || ids.includes(id)) && (!changed || !approved));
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

export async function runEvals(url, suite) {
  let hasPassed = false;
  process.once("exit", () => {
    if (!hasPassed) process.exitCode = 1;
  });
  const { values } = parseArgs({
    options: { only: { type: "string" }, changed: { type: "boolean" }, approve: { type: "string" } },
  });
  const place = nameOf(url);
  if (values.approve !== undefined) {
    process.stdout.write(await approve(place, values.approve));
    hasPassed = true;
    return [];
  }
  checkSettings(suite);
  const { name, questions } = await openEval(place);
  const picked = chosen(questions, values);
  const money = wallet(suite.budget);
  const first = await runAll(suite, picked, money);
  const doubtful = clearlyWorse(picked, first);
  const second = await runAll(suite, doubtful, money, suite.trials);
  const worse = clearlyWorse(doubtful, second).map(({ id }) => id);
  const results = [...first, ...second];
  const run = {
    name,
    model: suite.model,
    ...(suite.baseline && { baseline: suite.baseline.model }),
    finishedAt: new Date().toISOString(),
    trials: suite.trials,
    budget: suite.budget,
    spent: money.spent(),
    isStopped: money.stop.aborted,
    planned: (picked.length + doubtful.length) * suite.trials,
    worse,
    results,
  };
  const file = await saveRun(run);
  process.stdout.write(report(run, picked, file));
  hasPassed = !run.isStopped && worse.length === 0 && results.every(({ failure }) => failure === undefined);
  await endLeftovers(money.calls);
  return results;
}
