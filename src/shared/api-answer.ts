import { isRead, isStream } from "#/lib/api-limits.ts";
import { runAfter } from "#/lib/timer.ts";

const PICTURE = /^image\/[\w.+-]+(?:\s*;[^,]*)?$/iu;
const CACHE_PART = /^(?<name>[a-z-]+)(?:=(?<value>\w+))?$/u;
const AFTER_THE_BROWSER_MS = 1000;
const LONGEST_TIMER_MS = 2_147_483_647;

const partsOf = (value: string | null | undefined) =>
  (value ?? "").split(",").map((part) => part.trim().toLowerCase());

export function cacheControl(answer: Response, method: string) {
  const { status, headers } = answer;
  const cache = headers.get("cache-control");
  const parts = partsOf(cache).map(
    (part) => CACHE_PART.exec(part)?.groups ?? {},
  );
  const isClear = parts.every(({ name }) => name !== undefined);
  const has = (word: string) =>
    isClear && parts.some(({ name }) => name === word);
  const [time, ...more] = parts.filter(({ name }) => name === "max-age");
  const seconds = time?.value ?? "";
  const mayBeKept =
    status === 200 &&
    isRead(method) &&
    PICTURE.test(headers.get("content-type") ?? "") &&
    !headers.has("set-cookie") &&
    isClear &&
    !has("no-store") &&
    !has("no-cache") &&
    more.length === 0 &&
    /^[1-9]\d*$/u.test(seconds);
  const isWhole =
    isStream(answer) ||
    partsOf(cache?.replaceAll(/"[^"]*"/gu, "")).includes("no-transform");
  return `private, ${mayBeKept ? `max-age=${seconds}` : "no-store"}${isWhole ? ", no-transform" : ""}`;
}

export const mayNotWait = (answer: Response) =>
  isStream(answer) ||
  partsOf(answer.headers.get("x-accel-buffering")).every(
    (part) => part === "no",
  );

export function endWhenBroken(
  { body, headers }: Response,
  { limit, end }: { limit: number; end: () => void },
) {
  const ms = limit + AFTER_THE_BROWSER_MS;
  if (body === null) {
    return body;
  }
  const mayBeSilent = isStream({ headers }) || ms > LONGEST_TIMER_MS;
  const reader = body.getReader();
  const ending = { isOver: false };
  const stopAll = () => {
    if (!ending.isOver) {
      ending.isOver = true;
      end();
    }
  };
  return new ReadableStream<Uint8Array<ArrayBuffer>>(
    {
      pull: async (controller) => {
        const stop = mayBeSilent ? undefined : runAfter(ms, stopAll);
        try {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch {
          stopAll();
          controller.error();
        } finally {
          stop?.();
        }
      },
      cancel: async (reason) => {
        ending.isOver = true;
        await reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
}
