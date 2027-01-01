import type { Query, QueryCache, QueryClient } from "@tanstack/react-query";

import { LEAVES_COOKIE, READ_MS } from "#/lib/api-limits.ts";
import { HIDDEN, neverComeBack } from "#/lib/never-kept.ts";
import {
  isFreeLeave,
  isLoggedOut,
  isLogOut,
  isOtherPerson,
  noteLeft,
  noteTurn,
  signedOutError,
  wasLoadedForOtherPerson,
  wasMadeForPerson,
  wasSentAwayByLogOut,
  watchPerson,
} from "#/lib/page-person.ts";
import { RequestError } from "#/lib/request-error.ts";
import { readStored, writeStored } from "#/lib/storage.browser.ts";
import { runAfter, sleep, within } from "#/lib/timer.ts";

type Options = {
  readonly signInAddress: () => string | Promise<string>;
  readonly forget?: () => void;
  readonly person: (() => string | undefined) | null;
};

const MOST_LEAVES = 3;
const WITHIN_MS = 5 * 60_000;
const LONGEST_LOAD_MS = 10_000;
const LONGEST_RELOAD_MS = READ_MS + 5000;
const LONGEST_DRAW_MS = 200;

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
    try {
      query.setState({ data: undefined });
    } finally {
      cache.remove(query);
    }
    return true;
  }
  return false;
}

function evenIfItFails(run: () => void) {
  try {
    run();
  } catch (error) {
    reportError(error);
  }
}

function hideQuery(
  cache: QueryCache,
  query: Query,
  shown: Pick<Query["state"], "error">,
) {
  const mayShowMore =
    query.getObserversCount() > 0 ||
    query.state.fetchStatus !== "idle" ||
    cache.get(query.queryHash) !== query;
  if (!dropUnseen(cache, query) && mayShowMore) {
    void query.cancel({ silent: true });
    query.setState({
      ...shown,
      data: undefined,
      dataUpdatedAt: 0,
      errorUpdatedAt: Date.now(),
      fetchStatus: "idle",
      status: "error",
    });
    cache.add(query);
  }
}

function hideData(cache: QueryCache, shown: Query[], reason: unknown) {
  const all = [...new Set([...shown, ...cache.getAll()])];
  for (const query of all) {
    evenIfItFails(() => {
      hideQuery(cache, query, {
        error: reason instanceof Error ? reason : null,
      });
    });
  }
  return all.every(({ observers }) =>
    observers.every((each) => each.getCurrentResult().data === undefined),
  );
}

function onceDrawn(run: () => void) {
  const stop = runAfter(LONGEST_DRAW_MS, run);
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      stop();
      run();
    });
  });
}

function curtain() {
  const sheet = new CSSStyleSheet();
  sheet.insertRule(HIDDEN);
  const open = () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (each) => each !== sheet,
    );
  };
  const close = () => {
    open();
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  };
  return { open, close };
}

function goToStart() {
  const { history, location, scrollX, scrollY } = globalThis;
  const state: unknown = history.state;
  const { href } = location;
  const write = (kept: unknown, address: string) => {
    History.prototype.replaceState.call(history, kept, "", address);
  };
  write(null, `${location.origin}/`);
  globalThis.scrollTo({ left: 0, top: 0, behavior: "instant" });
  return () => {
    write(state, href);
    globalThis.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
  };
}

const placeOf = ({ origin, pathname }: URL | Location) => origin + pathname;

async function neverSent(): Promise<never> {
  throw new RequestError({ status: 401 });
}

function watchOldSaves(queryClient: QueryClient) {
  const saves = queryClient.getMutationCache();
  const running = new Set<object>();
  queryClient.setQueryData = new Proxy(
    queryClient.setQueryData.bind(queryClient),
    {
      apply: (write, client, given): unknown =>
        running.size > 0 ? undefined : Reflect.apply(write, client, given),
    },
  );
  const isOld = (save: object) => running.has(save);
  saves.subscribe((event) => {
    if (
      event.type === "updated" &&
      (event.action.type === "error" || event.action.type === "success") &&
      isOld(event.mutation)
    ) {
      const { mutation } = event;
      runAfter(0, () => {
        running.delete(mutation);
        if (running.size === 0) {
          void queryClient.invalidateQueries();
        }
      });
    }
  });
  const note = () => {
    for (const save of saves.findAll({ status: "pending" })) {
      if (!isOld(save)) {
        running.add(save);
        save.setOptions({ ...save.options, mutationFn: neverSent });
        save.setOptions = () => undefined;
      }
    }
  };
  return { isOld, note };
}

type OldSaves = ReturnType<typeof watchOldSaves>;

function leaver(
  queryClient: QueryClient,
  options: Options,
  oldSaves: OldSaves,
) {
  const { location } = globalThis;
  const cache = queryClient.getQueryCache();
  const page = curtain();
  const questions = neverComeBack();
  const stays = new Set<(nothing: undefined) => void>();
  const leaving: {
    from?: unknown;
    stopWaiting?: () => void;
    goBack?: () => void;
    isReloading?: boolean;
  } = {};
  const shown: Query[] = [];
  const isLeaving = () => "from" in leaving;
  const end = () => {
    questions.asksNothing = false;
    leaving.stopWaiting?.();
    delete leaving.stopWaiting;
    delete leaving.from;
    delete leaving.goBack;
    shown.length = 0;
    for (const tell of stays) {
      tell(undefined);
    }
    stays.clear();
  };
  const stay = () => {
    if (isLeaving() && leaving.isReloading !== true) {
      wasLoadedForOtherPerson();
      noteTurn();
      oldSaves.note();
      const isHidden = hideData(cache, shown, leaving.from);
      if (!isHidden) {
        page.close();
      }
      end();
      runAfter(0, () => {
        if (isHidden && !isLeaving()) {
          page.open();
        }
      });
    }
  };
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      leaving.stopWaiting?.();
      leaving.from = event;
      leaving.isReloading = true;
      oldSaves.note();
    }
  });
  queryClient.getMutationCache().subscribe((event) => {
    if (
      leaving.isReloading === true &&
      event.type === "updated" &&
      event.action.type === "pending"
    ) {
      oldSaves.note();
    }
  });
  if ("navigation" in globalThis) {
    const stopped: { undo?: () => void } = {};
    navigation.addEventListener("navigateerror", () => {
      if (leaving.stopWaiting) {
        stopped.undo = runAfter(0, () => {
          evenIfItFails(() => leaving.goBack?.());
          stay();
        });
      }
    });
    navigation.addEventListener("navigate", () => stopped.undo?.());
  }
  const findAddress = async (reason: unknown) => {
    try {
      const asked = (async () => options.signInAddress())();
      return new URL(await within(LONGEST_LOAD_MS, asked), location.href);
    } catch (error) {
      if (leaving.from === reason) {
        stay();
      }
      throw error;
    }
  };
  const leave = async (error: unknown) => {
    if (isLeaving()) {
      if (!isLogOut(error) || leaving.from === error) {
        return;
      }
      leaving.stopWaiting?.();
      delete leaving.stopWaiting;
      wasLoadedForOtherPerson();
    }
    leaving.from = error;
    const isOther = isOtherPerson(error);
    const address = isOther ? new URL(location.href) : await findAddress(error);
    if (leaving.from !== error) {
      return;
    }
    const isThere = !leaving.goBack && placeOf(address) === placeOf(location);
    if (!isOther && isThere) {
      for (const query of cache.getAll()) {
        evenIfItFails(() => {
          dropUnseen(cache, query);
        });
      }
      end();
      return;
    }
    shown.push(...cache.getAll().filter((query) => !shown.includes(query)));
    const hasShownNothing =
      queryClient.getMutationCache().getAll().length === 0 &&
      shown.every(({ state }) => state.data === undefined);
    oldSaves.note();
    const mayLeave = leaveCounter();
    try {
      options.forget?.();
    } finally {
      if (isFreeLeave() || mayLeave()) {
        page.close();
        onceDrawn(() => {
          if (leaving.from === error && !leaving.stopWaiting) {
            leaving.stopWaiting = runAfter(
              isOther ? LONGEST_RELOAD_MS : LONGEST_LOAD_MS,
              stay,
            );
            questions.asksNothing = true;
            if (isOther) {
              noteLeft();
              if (wasMadeForPerson()) {
                evenIfItFails(() => {
                  leaving.goBack = goToStart();
                });
              }
              location.reload();
            } else if (hasShownNothing || isLoggedOut()) {
              location.replace(address);
            } else {
              location.assign(address);
            }
          }
        });
      } else {
        stay();
      }
    }
  };
  const untilItStays = async () => {
    const { promise, resolve } = Promise.withResolvers<undefined>();
    stays.add(resolve);
    void leave(signedOutError());
    await promise;
  };
  return { leave, untilItStays };
}

const current: { untilItStays?: () => Promise<void> } = {};

export async function reportSignedOut() {
  if (!("document" in globalThis)) {
    return;
  }
  if (current.untilItStays === undefined) {
    throw new Error("Call leaveWhenSignedOut in router.tsx first");
  }
  await current.untilItStays();
}

async function dropWayBack({ signInAddress }: Options) {
  const { location } = globalThis;
  const asked = (async () => signInAddress())();
  const found = await Promise.race([asked, sleep(LONGEST_DRAW_MS)]);
  if (found === undefined) {
    return;
  }
  const address = new URL(found, location.href);
  if (
    placeOf(address) === placeOf(location) &&
    address.search !== location.search
  ) {
    location.replace(address);
  }
}

export function leaveWhenSignedOut(queryClient: QueryClient, options: Options) {
  if (!("document" in globalThis)) {
    return;
  }
  const oldSaves = watchOldSaves(queryClient);
  const { leave, untilItStays } = leaver(queryClient, options, oldSaves);
  current.untilItStays = untilItStays;
  if (options.person !== null) {
    watchPerson(options.person(), {
      askAgain: () => void queryClient.invalidateQueries(),
      leave: (error) => void leave(error),
    });
    if (wasSentAwayByLogOut()) {
      void dropWayBack(options).catch(reportError);
    }
  }
  neverComeBack().handOver();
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
    if (
      event.type === "updated" &&
      event.action.type === "error" &&
      !oldSaves.isOld(event.mutation)
    ) {
      look(event.action.error);
    }
  });
}
