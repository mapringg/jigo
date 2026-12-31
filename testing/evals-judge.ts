import { randomInt } from "node:crypto";

import { paid } from "./evals-calls.ts";
import type { Purse } from "./evals-calls.ts";
import type { EvalBaseline, EvalSuite } from "./evals-types.ts";

export async function scoreOf<Question, Answer>(
  judge: NonNullable<EvalSuite<Question, Answer>["judge"]>,
  { question, answer }: { question: Question; answer: Answer },
  purse: Purse,
) {
  const score = await paid("judge", purse, async (run) =>
    judge(question, answer, run),
  );
  if (!(Number.isFinite(score) && score >= 0 && score <= 1)) {
    throw new Error(`The judge gave ${score}, not a number from 0 to 1`);
  }
  return score;
}

export async function winnerOf<Question, Answer>(
  judge: EvalBaseline<Question, Answer>["judge"],
  {
    question,
    ...answers
  }: { question: Question; candidate: Answer; baseline: Answer },
  purse: Purse,
) {
  const [first, second] =
    randomInt(2) === 0
      ? (["candidate", "baseline"] as const)
      : (["baseline", "candidate"] as const);
  const pair = { first: answers[first], second: answers[second] };
  const choice = await paid("judge", purse, async (run) =>
    judge(question, pair, run),
  );
  const winners = new Map([
    ["first", first],
    ["second", second],
    ["same", "same"],
  ] as const);
  const winner = winners.get(choice);
  if (winner === undefined) {
    throw new Error(`The judge gave ${choice}, not first, second or same`);
  }
  return winner;
}
