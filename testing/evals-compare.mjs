const CHANCE_LIMIT = 2;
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

export function fellBeyondChance(rows) {
  let fall = 0;
  let variance = 0;
  for (const { was, now } of rows) {
    const trials = was.trials + now.trials;
    const passes = was.passRate * was.trials + now.passRate * now.trials;
    fall += was.passRate * was.trials - (passes * was.trials) / trials;
    variance += (was.trials * now.trials * passes * (trials - passes)) / (trials ** 2 * (trials - 1));
  }
  return variance > ROUNDING && fall / Math.sqrt(variance) >= CHANCE_LIMIT - ROUNDING;
}
