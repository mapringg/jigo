import type { AskedQuestion, EvalResult, Score } from "./evals-types.ts";

const CHANCE_LIMIT = 0.025;
export const CONFIRM_LIMIT = 0.05;
const ROUNDING = 1e-9;

type Change = { readonly was: Score; readonly now: Score };
export type Row = Change & { readonly id: string };

const sum = (values: readonly number[]) => {
  let total = 0;
  for (const value of values) {
    total += value;
  }
  return total;
};

export const mean = (values: readonly number[]) => sum(values) / values.length;
export const rate = (results: readonly { readonly passed: boolean }[]) =>
  mean(results.map(({ passed }) => (passed ? 1 : 0)));

export function compared(
  questions: readonly AskedQuestion[],
  results: readonly EvalResult<unknown>[],
): Row[] {
  return questions.flatMap(({ id, approved }) => {
    const own = results.filter((result) => result.id === id);
    return approved !== undefined && own.length > 0
      ? [
          {
            id,
            was: approved,
            now: { passRate: rate(own), trials: own.length },
          },
        ]
      : [];
  });
}

const passesOf = ({ passRate, trials }: Score) => Math.round(passRate * trials);

export const isLower = ({ was, now }: Change) =>
  passesOf(was) * now.trials > passesOf(now) * was.trials;

export const broken = (rows: readonly Row[]) =>
  rows
    .filter(({ was, now }) => was.passRate === 1 && now.passRate === 0)
    .map(({ id }) => id);

function luckOfNew({ was, now }: Change) {
  const passes = passesOf(was) + passesOf(now);
  const fewest = Math.max(0, passes - was.trials);
  const most = Math.min(passes, now.trials);
  let last = 1;
  const odds = [...Array.from({ length: fewest }, () => 0), last];
  for (let count = fewest; count < most; count += 1) {
    last =
      (last * (passes - count) * (now.trials - count)) /
      ((count + 1) * (was.trials - passes + count + 1));
    odds.push(last);
  }
  const all = sum(odds);
  return odds.map((value) => value / all);
}

function sumOfBoth(left: readonly number[], right: readonly number[]) {
  const both = Array.from({ length: left.length + right.length - 1 }, () => 0);
  for (const [first, chance] of left.entries()) {
    for (const [second, other] of right.entries()) {
      both[first + second] = (both[first + second] ?? 0) + chance * other;
    }
  }
  return both;
}

export function chanceOfFall(rows: readonly Change[]) {
  const passes = sum(rows.map(({ now }) => passesOf(now)));
  let totals = [1];
  for (const row of rows) {
    totals = sumOfBoth(totals, luckOfNew(row));
  }
  return sum(totals.slice(0, passes + 1));
}

export const fellBeyondChance = (
  rows: readonly Change[],
  limit = CHANCE_LIMIT,
) => chanceOfFall(rows) <= limit + ROUNDING;
