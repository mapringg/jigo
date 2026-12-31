import type { Query, QueryCache, QueryClient } from "@tanstack/react-query";

import { LEAVES_COOKIE } from "#/lib/api-limits.ts";
import { RequestError } from "#/lib/request-error.ts";
import { readStored, writeStored } from "#/lib/storage.browser.ts";
import { runAfter, within } from "#/lib/timer.ts";

type Options = {
  readonly signInAddress: () => string | Promise<string>;
  readonly forget?: () => void;
};

const MOST_LEAVES = 3;
const WITHIN_MS = 5 * 60_000;
const LONGEST_LOAD_MS = 10_000;
const LONGEST_SHOW_MS = 1000;
const MOVES = ["wheel", "touchmove", "pointerdown", "keydown"];

export const isSignedOut = (error: unknown) =>
  error instanceof RequestError && error.status === 401;

const inSession = {
  read: () => readStored("session", LEAVES_COOKIE),
  write: (times: string) => {
    writeStored("session", LEAVES_COOKIE, times);
  },
};

const inCookie = {
  read: () =>
    document.cookie
      .split("; ")
      .find((cookie) => cookie.startsWith(`${LEAVES_COOKIE}=`))
      ?.slice(LEAVES_COOKIE.length + 1) ?? null,
  write: (times: string) => {
    document.cookie = `${LEAVES_COOKIE}=${times}; path=/; max-age=${WITHIN_MS / 1000}; samesite=lax`;
  },
};

function timesIn({ read }: typeof inSession) {
  try {
    return read() ?? "";
  } catch {
    return "";
  }
}

function countIn(store: typeof inSession, earlier: string, now: number) {
  const lately = earlier
    .split(".")
    .filter((time) => Math.abs(now - Number(time)) < WITHIN_MS);
  const isAllowed = lately.length < MOST_LEAVES;
  const times = (isAllowed ? [...lately, now] : lately).join(".");
  try {
    store.write(times);
  } catch {
    return undefined;
  }
  return timesIn(store) === times ? isAllowed : undefined;
}

function leaveCounter() {
  const [session, cookie] = [timesIn(inSession), timesIn(inCookie)];
  return () => {
    const now = Date.now();
    return (
      countIn(inSession, session, now) ??
      countIn(inCookie, cookie, now) ??
      false
    );
  };
}

function dropUnseen(cache: QueryCache, query: Query) {
  if (query.getObserversCount() === 0 && query.state.data !== undefined) {
    cache.remove(query);
    query.setState({ data: undefined });
    return true;
  }
  return false;
}

function hideData(queryClient: QueryClient, shown: Query[], error: unknown) {
  const cache = queryClient.getQueryCache();
  for (const query of new Set([...shown, ...cache.getAll()])) {
    const mayShowMore =
      query.getObserversCount() > 0 ||
      query.state.fetchStatus !== "idle" ||
      cache.get(query.queryHash) !== query;
    if (!dropUnseen(cache, query) && mayShowMore) {
      void query.cancel({ silent: true });
      query.setState({
        data: undefined,
        dataUpdatedAt: 0,
        error: error instanceof Error ? error : null,
        fetchStatus: "idle",
        status: "error",
      });
      cache.add(query);
    }
  }
}

function rememberPlace() {
  const { scrollX, scrollY, location } = globalThis;
  const { href } = location;
  const moved = new AbortController();
  for (const move of MOVES) {
    globalThis.addEventListener(
      move,
      () => {
        moved.abort();
      },
      { signal: moved.signal, passive: true, capture: true },
    );
  }
  const goBack = (last: number) => {
    requestAnimationFrame(() => {
      if (moved.signal.aborted || location.href !== href) {
        moved.abort();
        return;
      }
      globalThis.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
      if (Math.abs(globalThis.scrollY - scrollY) < 1 || Date.now() > last) {
        moved.abort();
      } else {
        goBack(last);
      }
    });
  };
  return () => {
    if (scrollX > 0 || scrollY > 0) {
      goBack(Date.now() + LONGEST_SHOW_MS);
    }
  };
}

const placeOf = ({ origin, pathname }: URL | Location) => origin + pathname;

function leaver(queryClient: QueryClient, options: Options) {
  const { location } = globalThis;
  const cache = queryClient.getQueryCache();
  const leaving: { from?: unknown; stopWaiting?: () => void } = {};
  const stays = new Set<(nothing: undefined) => void>();
  const shown: Query[] = [];
  const isLeaving = () => "from" in leaving;
  const end = () => {
    leaving.stopWaiting?.();
    delete leaving.stopWaiting;
    delete leaving.from;
    shown.length = 0;
    for (const tell of stays) {
      tell(undefined);
    }
    stays.clear();
  };
  const stay = () => {
    if (isLeaving()) {
      try {
        hideData(queryClient, shown, leaving.from);
      } finally {
        end();
      }
    }
  };
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      const isGone = (query: Query) => cache.get(query.queryHash) !== query;
      if (shown.some((query) => isGone(query))) {
        stay();
      }
      end();
      const goBackToPlace = rememberPlace();
      void queryClient.resetQueries().then(goBackToPlace);
    }
  });
  if ("navigation" in globalThis) {
    const stopped: { undo?: () => void } = {};
    navigation.addEventListener("navigateerror", () => {
      if (leaving.stopWaiting) {
        stopped.undo = runAfter(0, stay);
      }
    });
    navigation.addEventListener("navigate", () => stopped.undo?.());
  }
  const findAddress = async () => {
    try {
      const asked = (async () => options.signInAddress())();
      return new URL(await within(LONGEST_LOAD_MS, asked), location.href);
    } catch (error) {
      stay();
      throw error;
    }
  };
  const leave = async (error: unknown) => {
    if (isLeaving()) {
      return;
    }
    leaving.from = error;
    const address = await findAddress();
    if (leaving.from !== error) {
      return;
    }
    if (placeOf(address) === placeOf(location)) {
      for (const query of cache.getAll()) {
        dropUnseen(cache, query);
      }
      end();
      return;
    }
    shown.splice(0, shown.length, ...cache.getAll());
    const hasShownNothing =
      queryClient.getMutationCache().getAll().length === 0 &&
      shown.every(({ state }) => state.data === undefined);
    const mayLeave = leaveCounter();
    try {
      options.forget?.();
    } finally {
      if (mayLeave()) {
        if (hasShownNothing) {
          location.replace(address);
        } else {
          location.assign(address);
        }
        leaving.stopWaiting = runAfter(LONGEST_LOAD_MS, stay);
      } else {
        stay();
      }
    }
  };
  const untilItStays = async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    stays.add(resolve);
    void leave(new RequestError({ status: 401 }));
    await promise;
  };
  return { leave, untilItStays };
}

const page: { untilItStays?: () => Promise<void> } = {};

export async function reportSignedOut() {
  if (!("document" in globalThis)) {
    return;
  }
  if (page.untilItStays === undefined) {
    throw new Error("Call leaveWhenSignedOut in router.tsx first");
  }
  await page.untilItStays();
}

export function leaveWhenSignedOut(queryClient: QueryClient, options: Options) {
  if (!("document" in globalThis)) {
    return;
  }
  const { leave, untilItStays } = leaver(queryClient, options);
  page.untilItStays = untilItStays;
  const look = (error: unknown) => {
    if (isSignedOut(error)) {
      void leave(error);
    }
  };
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "added") {
      look(event.query.state.error);
    } else if (event.type === "updated" && event.action.type === "error") {
      look(event.action.error);
    } else if (event.type === "updated" && event.action.type === "setState") {
      look(event.action.state.error);
    }
  });
  queryClient.getMutationCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "error") {
      look(event.action.error);
    }
  });
}
