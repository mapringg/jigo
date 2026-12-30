import type { EvalRun, Trial } from "./evals-types.ts";

const RUNS_AT_ONCE = 5;
const STOP_GRACE_MS = 2000;
const ROUNDING = 1e-9;
export const TIME_LIMIT_MS = 600_000;

class StopError extends Error {
  public override name = "StopError";
}

export type Money = {
  readonly calls: Set<Promise<unknown>>;
  readonly stop: AbortSignal;
  readonly spent: () => number;
  readonly spentOn: (questions: readonly { readonly id: string }[]) => number;
  readonly canPay: (cost: number) => boolean;
  readonly pay: (cost: number, id: string) => void;
};

export type Purse = {
  readonly calls: Money["calls"];
  readonly signal: AbortSignal;
  readonly pay: (cost: number) => void;
};

export function wallet(budget: number): Money {
  const stop = new AbortController();
  let spent = 0;
  const spentOn = new Map<string, number>();
  return {
    calls: new Set(),
    stop: stop.signal,
    spent: () => spent,
    spentOn: (questions) => {
      let sum = 0;
      for (const { id } of questions) {
        sum += spentOn.get(id) ?? 0;
      }
      return sum;
    },
    canPay: (cost) => spent + cost <= budget * (1 + ROUNDING),
    pay(cost, id) {
      if (!Number.isFinite(cost) || cost < 0) {
        throw new Error(`spend() got ${cost}, not a cost of 0 or more`);
      }
      spent += cost;
      spentOn.set(id, (spentOn.get(id) ?? 0) + cost);
      if (spent > budget * (1 + ROUNDING)) {
        stop.abort(new StopError("The run reached its spending limit"));
      }
    },
  };
}

async function whenAborted(signal: AbortSignal) {
  const { promise, reject } = Promise.withResolvers<never>();
  const fail = () => {
    const reason: unknown = signal.reason;
    reject(reason instanceof Error ? reason : new Error(String(reason)));
  };
  if (signal.aborted) {
    fail();
  } else {
    signal.addEventListener("abort", fail, { once: true });
  }
  return promise;
}

async function forgetWhenDone(calls: Money["calls"], answer: Promise<unknown>) {
  try {
    await answer;
    calls.delete(answer);
  } catch {
    calls.delete(answer);
  }
}

export async function paid<Value>(
  what: string,
  { calls, signal, pay }: Purse,
  call: (run: EvalRun) => Promise<Value>,
) {
  signal.throwIfAborted();
  const costs: number[] = [];
  const spend = (cost: number) => {
    pay(cost);
    costs.push(cost);
  };
  const answer = Promise.resolve(call({ signal, spend }));
  calls.add(answer);
  void forgetWhenDone(calls, answer);
  const value = await answer;
  if (costs.length === 0) {
    throw new Error(
      `The ${what} reported no cost; call spend() after each model call`,
    );
  }
  return value;
}

function reasonFor(error: unknown) {
  const message: unknown = error instanceof Error ? error.message : "";
  return typeof message === "string" && message !== ""
    ? message
    : `It crashed: ${String(error)}`;
}

export async function runTrial<Answer>(
  money: Money,
  { id, limit = TIME_LIMIT_MS }: { id: string; limit: number | undefined },
  fill: (trial: Trial<Answer>, purse: Purse) => Promise<void>,
) {
  const trial: Trial<Answer> = {};
  const late = new StopError("It did not finish in time");
  const clock = new AbortController();
  const signal = AbortSignal.any([clock.signal, money.stop]);
  const purse = {
    calls: money.calls,
    signal,
    pay: (cost: number) => money.pay(cost, id),
  };
  const started = performance.now();
  const timer = setTimeout(() => clock.abort(late), limit);
  try {
    await Promise.race([fill(trial, purse), whenAborted(signal)]);
    signal.throwIfAborted();
    if (performance.now() - started > limit) {
      throw late;
    }
    return { ...trial, passed: trial.passed === true };
  } catch (error) {
    return money.stop.aborted
      ? undefined
      : { ...trial, passed: false, failure: reasonFor(error) };
  } finally {
    clearTimeout(timer);
    clock.abort(new StopError("This trial is over"));
  }
}

export async function fewAtOnce<Item>(
  items: readonly Item[],
  money: Money,
  work: (item: Item) => Promise<void>,
) {
  const waiting = items.values();
  const worker = async () => {
    for (const item of waiting) {
      if (money.stop.aborted) {
        return;
      }
      await work(item);
    }
  };
  await Promise.all(Array.from({ length: RUNS_AT_ONCE }, worker));
}

export async function endLeftovers(calls: Money["calls"]) {
  if (calls.size === 0) {
    return;
  }
  const grace = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => grace.resolve(undefined), STOP_GRACE_MS);
  await Promise.race([Promise.allSettled(calls), grace.promise]);
  clearTimeout(timer);
  if (calls.size === 0) {
    return;
  }
  const printed = Promise.withResolvers<undefined>();
  process.stdout.write(
    `${calls.size} calls ignored the signal to stop, so this command ends them now.\n`,
    () => printed.resolve(undefined),
  );
  await printed.promise;
  process.exit(1);
}

export function ignoreStopped(error: unknown) {
  const cause = error instanceof Error ? error.cause : undefined;
  const isStopped =
    error instanceof StopError ||
    cause instanceof StopError ||
    (error instanceof Error && error.name === "AbortError");
  if (!isStopped) {
    throw error;
  }
}
