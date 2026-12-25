import { createHash, randomInt } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { isText, questionProblems } from "../core/eval-data.mjs";
import { fewAtOnce, ignoreStopped, paid, runTrial } from "./evals-calls.mjs";
import { readJson, stopOn } from "./evals-files.mjs";
import { amount } from "./evals-report.mjs";

const SHAPE =
  '{ "cases": [{ "id": "j01", "question": "<question id>", "good": <answer>, "faulty": <answer>, "fault": "<kind of fault>" }] }';

export async function scoreOf(judge, question, answer, money, signal) {
  const score = await paid("judge", money, signal, (run) => judge(question, answer, run));
  if (!(Number.isFinite(score) && score >= 0 && score <= 1))
    throw new Error(`The judge gave ${score}, not a number from 0 to 1`);
  return score;
}

async function choiceOf(judge, question, pair, money, signal) {
  const choice = await paid("judge", money, signal, (run) => judge(question, pair, run));
  if (!["first", "second", "same"].includes(choice))
    throw new Error(`The judge gave ${choice}, not first, second or same`);
  return choice;
}

export async function winnerOf(judge, question, answers, money, signal) {
  const [first, second] = randomInt(2) === 0 ? ["candidate", "baseline"] : ["baseline", "candidate"];
  const pair = { first: answers[first], second: answers[second] };
  return { first, second, same: "same" }[await choiceOf(judge, question, pair, money, signal)];
}

const filesOf = ({ name, folder }) => ({
  pairsFile: join(folder, "judge", `${name}.json`),
  triedFile: join(folder, "judge", `${name}.tried.json`),
});
export const hashOf = (setup) =>
  createHash("sha256")
    .update(setup ?? "")
    .digest("hex");

export async function judgeNotice(place, { judge, baseline, judgeSetup }) {
  if (!judge && !baseline) return "";
  const { pairsFile, triedFile } = filesOf(place);
  try {
    if ((await readJson(pairsFile)) === undefined) return "";
    const tried = await readJson(triedFile);
    if (tried === undefined)
      return "The judge has not been tried on its known faults yet. To try it, use --try-judge.\n";
    return tried?.setup === hashOf(judgeSetup)
      ? ""
      : "The judge changed since it was last tried on its known faults. To try it again, use --try-judge.\n";
  } catch (error) {
    return `${error.message.replaceAll(/\s+/g, " ")}. Fix or delete that file, then try the judge with --try-judge.\n`;
  }
}

function pairProblems(data, items) {
  const problems = questionProblems(data);
  if (problems.length > 0) return problems;
  return data.cases.flatMap(({ id, question, good, faulty, fault }) => [
    ...(items.has(question) ? [] : [`Set "question" of ${id} to the id of a question of this eval.`]),
    ...([good, faulty].some((answer) => answer === undefined || answer === null)
      ? [`Give ${id} a "good" and a "faulty" answer.`]
      : []),
    ...(JSON.stringify(good) === JSON.stringify(faulty) ? [`Make the two answers of ${id} different.`] : []),
    ...(isText(fault) ? [] : [`Set "fault" of ${id} to the kind of fault, as text.`]),
  ]);
}

const JUDGES = {
  score: async (judge, question, { good, faulty }, money, signal) => {
    const scores = await Promise.all([good, faulty].map((answer) => scoreOf(judge, question, answer, money, signal)));
    return { isCaught: scores[0] > scores[1], detail: `good ${scores[0]}, faulty ${scores[1]}` };
  },
  "side by side": async (judge, question, { good, faulty }, money, signal) => {
    const choices = await Promise.all([
      choiceOf(judge, question, { first: good, second: faulty }, money, signal),
      choiceOf(judge, question, { first: faulty, second: good }, money, signal),
    ]);
    return {
      isCaught: choices[0] === "first" && choices[1] === "second",
      detail: `good first: chose ${choices[0]}; good second: chose ${choices[1]}`,
    };
  },
};

function countsOf(results) {
  const kinds = Map.groupBy(results, ({ kind }) => kind);
  return Object.fromEntries(
    [...kinds].map(([kind, own]) => [
      kind,
      Object.fromEntries(
        [...Map.groupBy(own, ({ fault }) => fault)].map(([fault, pairs]) => [
          fault,
          { caught: pairs.filter(({ isCaught }) => isCaught).length, pairs: pairs.length },
        ]),
      ),
    ]),
  );
}

export function requireSetup({ judgeSetup }) {
  if (judgeSetup === undefined)
    throw new Error(
      "Set judgeSetup to the judge's model and instructions, so that a later run can tell when they change.",
    );
}

export async function askEach(items, money, limit, ask) {
  process.on("unhandledRejection", ignoreStopped);
  const finished = new Map();
  await fewAtOnce(items, money, async (item) => {
    const fill = async (trial, purse, signal) => Object.assign(trial, await ask(item, purse, signal));
    const result = await runTrial(money, item.id, fill, limit);
    if (result) finished.set(item, { ...item, ...result });
  });
  return items.filter((item) => finished.has(item)).map((item) => finished.get(item));
}

export async function tryJudge(place, suite, questions, money) {
  const judges = Object.entries({ score: suite.judge, "side by side": suite.baseline?.judge }).filter(
    ([, judge]) => judge,
  );
  if (judges.length === 0) throw new Error("--try-judge needs a judge, but this eval has none.");
  requireSetup(suite);
  const { pairsFile, triedFile } = filesOf(place);
  const data = await readJson(pairsFile);
  if (data === undefined) throw new Error(`Add ${pairsFile} with answers whose faults you know: ${SHAPE}`);
  const items = new Map(questions.map(({ id, item }) => [id, item]));
  stopOn(pairsFile, pairProblems(data, items));
  const tries = data.cases.flatMap((pair) =>
    judges.map(([kind, judge]) => ({ id: pair.id, fault: pair.fault.trim(), kind, judge, pair })),
  );
  const results = await askEach(tries, money, suite.timeLimitMs, async ({ kind, judge, pair }, purse, signal) =>
    JUDGES[kind](judge, suite.parse(items.get(pair.question)), pair, purse, signal),
  );
  const failed = results.filter(({ failure }) => failure !== undefined);
  const judged = results.filter(({ failure }) => failure === undefined);
  const missed = judged.filter(({ isCaught }) => !isCaught);
  const caught = countsOf(judged);
  const isComplete = !money.stop.aborted && failed.length === 0;
  const lines = [
    `${place.name}, judge only: ${results.length} of ${tries.length} tries finished, ${failed.length} failed. Spent ${amount(money.spent())} of ${suite.budget}.`,
    ...(money.stop.aborted ? ["Stopped: the run went over its spending limit."] : []),
    ...failed.map(({ kind, id, failure }) => `- ${id}, ${kind}, failed: ${failure}`),
    ...Object.entries(caught).flatMap(([kind, faults]) => [
      "",
      `Faults caught, ${kind}:`,
      ...Object.entries(faults).map(([fault, count]) => `- ${fault}: ${count.caught} of ${count.pairs} caught`),
    ]),
    ...(missed.length > 0
      ? ["", "Missed:", ...missed.map(({ kind, id, fault, detail }) => `- ${id}, ${kind}, ${fault}: ${detail}`)]
      : []),
    "",
    ...(isComplete ? [] : ["Not saved, because some tries failed or did not finish.", ""]),
  ];
  process.stdout.write(lines.join("\n"));
  if (isComplete) {
    const tried = { setup: hashOf(suite.judgeSetup), triedAt: new Date().toISOString().slice(0, 10), caught };
    await writeFile(triedFile, `${JSON.stringify(tried, null, 2)}\n`);
    process.stdout.write(`\nSaved: ${triedFile}\n`);
  }
  return isComplete && missed.length === 0;
}
