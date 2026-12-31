import type { QueryClient } from "@tanstack/react-query";

import { LEAVES_COOKIE } from "#/lib/api-limits.ts";
import { RequestError } from "#/lib/request-error.ts";
import { readStored, writeStored } from "#/lib/storage.browser.ts";
import { runAfter } from "#/lib/timer.ts";

type Options = {
  readonly signInAddress: () => string | Promise<string>;
  readonly forget?: () => void;
};

const MOST_LEAVES = 3;
const WITHIN_MS = 60_000;
const LONGEST_LOAD_MS = 10_000;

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

function countIn({ read, write }: typeof inSession, now: number) {
  try {
    const lately = (read() ?? "")
      .split(".")
      .filter((time) => Math.abs(now - Number(time)) < WITHIN_MS);
    if (lately.length >= MOST_LEAVES) {
      return false;
    }
    const times = [...lately, now].join(".");
    write(times);
    return read() === times ? true : undefined;
  } catch {
    return undefined;
  }
}

function mayLeave() {
  const now = Date.now();
  return countIn(inSession, now) ?? countIn(inCookie, now) ?? false;
}

function hideData(queryClient: QueryClient, error: unknown) {
  const cache = queryClient.getQueryCache();
  const withData = cache
    .getAll()
    .filter(({ state }) => state.data !== undefined);
  for (const query of withData) {
    if (query.getObserversCount() === 0) {
      cache.remove(query);
    } else {
      void query.cancel({ silent: true });
      query.setState({
        data: undefined,
        dataUpdatedAt: 0,
        error: error instanceof Error ? error : null,
        fetchStatus: "idle",
        status: "error",
      });
    }
  }
}

const hasShownNothing = (queryClient: QueryClient) =>
  queryClient.getMutationCache().getAll().length === 0 &&
  queryClient
    .getQueryCache()
    .getAll()
    .every(({ state }) => state.data === undefined);

const placeOf = ({ origin, pathname }: URL | Location) => origin + pathname;

function leaver(queryClient: QueryClient, options: Options) {
  const { location } = globalThis;
  const leaving: { from?: unknown; stopWaiting?: () => void } = {};
  const isLeaving = () => "from" in leaving;
  const end = () => {
    leaving.stopWaiting?.();
    delete leaving.stopWaiting;
    delete leaving.from;
  };
  const stay = () => {
    if (isLeaving()) {
      hideData(queryClient, leaving.from);
      end();
    }
  };
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true && isLeaving()) {
      end();
      void queryClient.resetQueries();
    }
  });
  if ("navigation" in globalThis) {
    navigation.addEventListener("navigateerror", () => {
      if (leaving.stopWaiting) {
        stay();
      }
    });
  }
  const findAddress = async () => {
    try {
      return new URL(await options.signInAddress(), location.href);
    } catch (error) {
      stay();
      throw error;
    }
  };
  return async (error: unknown) => {
    if (isLeaving()) {
      return;
    }
    leaving.from = error;
    const address = await findAddress();
    if (placeOf(address) === placeOf(location)) {
      end();
      return;
    }
    const isAllowed = mayLeave();
    try {
      options.forget?.();
    } finally {
      if (isAllowed) {
        leaving.stopWaiting = runAfter(LONGEST_LOAD_MS, stay);
        if (hasShownNothing(queryClient)) {
          location.replace(address);
        } else {
          location.assign(address);
        }
      } else {
        stay();
      }
    }
  };
}

export function leaveWhenSignedOut(queryClient: QueryClient, options: Options) {
  if (!("document" in globalThis)) {
    return;
  }
  const leave = leaver(queryClient, options);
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
