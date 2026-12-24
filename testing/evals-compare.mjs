const CHANCE_LIMIT = 0.025;
const ROUNDING = 1e-9;

export const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
export const rate = (results) => mean(results.map(({ passed }) => (passed ? 1 : 0)));

export function compared(questions, results) {
  return questions.flatMap(({ id, approved }) => {
    const own = results.filter((result) => result.id === id);
    return approved && own.length > 0 ? [{ id, was: approved, now: { passRate: rate(own), trials: own.length } }] : [];
  });
}

export const isLower = ({ was, now }) => was.passRate - now.passRate > ROUNDING;

export const broken = (rows) =>
  rows.filter(({ was, now }) => was.passRate === 1 && now.passRate === 0).map(({ id }) => id);

function luckOfNew({ was, now }) {
  const passes = Math.round(was.passRate * was.trials) + Math.round(now.passRate * now.trials);
  const fewest = Math.max(0, passes - was.trials);
  const most = Math.min(passes, now.trials);
  const odds = Array(most + 1).fill(0);
  odds[fewest] = 1;
  for (let count = fewest; count < most; count += 1)
    odds[count + 1] =
      (odds[count] * (passes - count) * (now.trials - count)) / ((count + 1) * (was.trials - passes + count + 1));
  const all = odds.reduce((sum, value) => sum + value, 0);
  return odds.map((value) => value / all);
}

function sumOfBoth(left, right) {
  const both = Array(left.length + right.length - 1).fill(0);
  for (const [first, chance] of left.entries())
    for (const [second, other] of right.entries()) both[first + second] += chance * other;
  return both;
}

export function chanceOfFall(rows) {
  const passes = rows.reduce((sum, { now }) => sum + Math.round(now.passRate * now.trials), 0);
  const totals = rows.map((row) => luckOfNew(row)).reduce(sumOfBoth, [1]);
  return totals.slice(0, passes + 1).reduce((sum, value) => sum + value, 0);
}

export const fellBeyondChance = (rows) => chanceOfFall(rows) <= CHANCE_LIMIT + ROUNDING;
