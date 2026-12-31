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

export async function sleep(ms: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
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
  signal?.throwIfAborted();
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
