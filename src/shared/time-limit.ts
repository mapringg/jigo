const MAX_TIMER_MS = 2_147_483_647;

export function timeLimit(ms: number) {
  if (!(ms >= 0 && ms <= MAX_TIMER_MS)) {
    throw new RangeError(`A time limit has 0 to ${MAX_TIMER_MS} ms`);
  }
  const limit = new AbortController();
  const late = () => {
    limit.abort(new DOMException("The operation timed out.", "TimeoutError"));
  };
  setTimeout(late, ms).unref();
  return limit.signal;
}
