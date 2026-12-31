export const MINUTE_MS = 60_000;
export const HOUR_MS = 60 * MINUTE_MS;
export const DAY_MS = 24 * HOUR_MS;

export function runAfter(ms: number, run: () => void) {
  const id = setTimeout(run, ms);
  return () => clearTimeout(id);
}

export function runEvery(ms: number, run: () => void) {
  const id = setInterval(run, ms);
  return () => clearInterval(id);
}

const reasonOf = (signal: AbortSignal): unknown =>
  signal.reason ??
  Object.assign(new Error("It was stopped"), { name: "AbortError" });

export function throwIfStopped(signal: AbortSignal | null | undefined) {
  if (signal?.aborted === true) {
    throw reasonOf(signal);
  }
}

export async function sleep(ms: number, signal?: AbortSignal) {
  throwIfStopped(signal);
  const done = new AbortController();
  await new Promise<void>((resolve) => {
    const stop = runAfter(ms, resolve);
    signal?.addEventListener(
      "abort",
      () => {
        stop();
        resolve();
      },
      { signal: done.signal },
    );
  });
  done.abort();
  throwIfStopped(signal);
}

export async function within<Result>(ms: number, work: Promise<Result>) {
  const done = new AbortController();
  const late = async () => {
    await sleep(ms, done.signal);
    throw new Error(`It did not finish within ${ms} ms`);
  };
  try {
    return await Promise.race([work, late()]);
  } finally {
    done.abort();
  }
}

export async function untilStopped<Result>(
  start: () => Promise<Result>,
  signal: AbortSignal | null | undefined,
) {
  throwIfStopped(signal);
  if (!signal) {
    return start();
  }
  const listening: { stop?: () => void } = {};
  const stopped = async () => {
    await new Promise<void>((resolve) => {
      listening.stop = () => resolve();
      signal.addEventListener("abort", listening.stop, { once: true });
    });
    throw reasonOf(signal);
  };
  try {
    return await Promise.race([stopped(), start()]);
  } finally {
    if (listening.stop) {
      signal.removeEventListener("abort", listening.stop);
    }
  }
}
