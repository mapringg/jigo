import { randomInt } from "node:crypto";

import { paid } from "./evals-calls.mjs";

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
