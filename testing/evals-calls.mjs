const RUNS_AT_ONCE = 5;
const STOP_GRACE_MS = 2_000;
const ROUNDING = 1e-9;
export const TIME_LIMIT_MS = 600_000;
class Stop extends Error {}

export function wallet(budget) {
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

export async function paid(what, money, signal, call) {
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

const reasonFor = (error) => (error instanceof Error && error.message ? error.message : `It crashed: ${String(error)}`);

export async function runTrial(money, id, fill, limit = TIME_LIMIT_MS) {
  const purse = { ...money, pay: (cost) => money.pay(cost, id) };
  const trial = {};
  const late = new Stop("It did not finish in time");
  const clock = new AbortController();
  const signal = AbortSignal.any([clock.signal, money.stop]);
  const started = performance.now();
  const timer = setTimeout(() => clock.abort(late), limit);
  try {
    await Promise.race([fill(trial, purse, signal), whenAborted(signal)]);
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

export async function fewAtOnce(items, money, work) {
  const waiting = items.values();
  const worker = async () => {
    for (const item of waiting) {
      if (money.stop.aborted) return;
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: RUNS_AT_ONCE }, worker));
}

export async function endLeftovers(calls) {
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

export function ignoreStopped(error) {
  if ([error, error?.cause].some((item) => item instanceof Stop) || error?.name === "AbortError") return;
  throw error;
}
