import type { AnyRouter } from "@tanstack/react-router";
import { z } from "zod/mini";

import { safeParseJson, stringifyJson } from "#/lib/json.ts";
import { readStored, writeStored } from "#/lib/storage.browser.ts";
import { runAfter } from "#/lib/timer.ts";

const placeSchema = z.object({ left: z.number(), top: z.number() });
const placesSchema = z.record(z.string(), placeSchema);
const visitedSchema = z.record(z.string(), placesSchema);

type Place = z.infer<typeof placeSchema>;
type Places = z.infer<typeof placesSchema>;

type Search = {
  readonly stop: () => void;
  readonly isOver: () => boolean;
  readonly isWaitingFor: (path: string) => boolean;
};

const STORED = "jigo-places";
const PAGE = ":root";
const LONGEST_WAIT_MS = 10_000;
const BY_PERSON = ["wheel", "touchstart", "pointerdown", "keydown"];

const placeOf = ({ scrollLeft: left, scrollTop: top }: Element) => ({
  left,
  top,
});

const isAt = (box: Element, { left, top }: Place) =>
  Math.abs(box.scrollLeft - left) < 2 && Math.abs(box.scrollTop - top) < 2;

const isAtEnd = (box: Element) =>
  box.scrollTop + box.clientHeight > box.scrollHeight - 2;

function pathTo(box: Element): string {
  const { localName, parentElement } = box;
  if (parentElement === null) {
    return PAGE;
  }
  const alike = [...parentElement.children].filter(
    (each) => each.localName === localName,
  );
  return `${pathTo(parentElement)} > ${localName}:nth-of-type(${alike.indexOf(box) + 1})`;
}

function storedPlaces(): Record<string, Places> {
  const text = readStored("session", STORED) ?? "{}";
  const { success, data } = safeParseJson(visitedSchema, text);
  return success ? { ...data } : {};
}

function untilItGrew(tryAgain: () => boolean) {
  const done = new AbortController();
  const { signal } = done;
  const look = () => {
    if (!signal.aborted && tryAgain()) {
      done.abort();
    }
  };
  const sizes = new ResizeObserver(look);
  const changes = new MutationObserver(() => requestAnimationFrame(look));
  sizes.observe(document.body);
  changes.observe(document.body, { childList: true, subtree: true });
  const forget = runAfter(LONGEST_WAIT_MS, () => done.abort());
  signal.addEventListener("abort", () => {
    sizes.disconnect();
    changes.disconnect();
    forget();
  });
  for (const type of BY_PERSON) {
    addEventListener(type, () => done.abort(), {
      capture: true,
      passive: true,
      signal,
    });
  }
  look();
  return done;
}

function goBackTo(places: Places): Search {
  const waiting = new Map(Object.entries(places));
  const reached = new Map<string, Place>();
  const isDone = (path: string, place: Place) => {
    const box = document.querySelector(path);
    if (box === null) {
      return false;
    }
    const last = reached.get(path);
    if (last !== undefined && !isAt(box, last) && !isAtEnd(box)) {
      return true;
    }
    box.scrollTo({ ...place, behavior: "instant" });
    reached.set(path, placeOf(box));
    return isAt(box, place);
  };
  const search = untilItGrew(() => {
    for (const [path, place] of waiting) {
      if (isDone(path, place)) {
        waiting.delete(path);
      }
    }
    return waiting.size === 0;
  });
  search.signal.addEventListener("abort", () => waiting.clear());
  return {
    stop: () => search.abort(),
    isOver: () => search.signal.aborted,
    isWaitingFor: (path) => waiting.has(path),
  };
}

function goToMark(
  hash: string,
  options: boolean | ScrollIntoViewOptions,
): Search {
  const search = untilItGrew(() => {
    const mark = document.querySelector(`#${CSS.escape(hash)}`);
    if (mark === null || mark.getClientRects().length === 0) {
      return false;
    }
    mark.scrollIntoView(options);
    return true;
  });
  return {
    stop: () => search.abort(),
    isOver: () => search.signal.aborted,
    isWaitingFor: () => false,
  };
}

const keyOf = ({ state, href }: AnyRouter["latestLocation"]) =>
  state.__TSR_key ?? href;

export function keepPlace(router: AnyRouter) {
  if (typeof document === "undefined") {
    return;
  }
  const visited = storedPlaces();
  let here: string | null = null;
  let search: Search | null = null;
  const remember = (path: string, box: Element | null) => {
    if (box !== null && here !== null && search?.isWaitingFor(path) !== true) {
      visited[here] = { ...visited[here], [path]: placeOf(box) };
    }
  };
  const rememberAll = () => {
    const known = here === null ? {} : visited[here];
    for (const path of new Set([PAGE, ...Object.keys(known ?? {})])) {
      remember(path, document.querySelector(path));
    }
  };
  const keep = ({ target }: Event) => {
    const box = target instanceof Element ? target : document.documentElement;
    remember(pathTo(box), box);
  };
  document.addEventListener("scroll", keep, { capture: true, passive: true });
  router.subscribe("onBeforeLoad", ({ toLocation }) => {
    rememberAll();
    if (keyOf(toLocation) !== here) {
      search?.stop();
      here = null;
    }
  });
  router.subscribe("onRendered", ({ toLocation }) => {
    const key = keyOf(toLocation);
    if (key === here && search?.isOver() === false) {
      return;
    }
    here = key;
    search?.stop();
    const places = visited[key] ?? {};
    const { hash, state } = toLocation;
    const howToMark = state.__hashScrollIntoViewOptions ?? true;
    const isNew = hash !== "" && howToMark !== false && !(PAGE in places);
    search = isNew ? goToMark(hash, howToMark) : goBackTo(places);
  });
  addEventListener("pagehide", () => {
    rememberAll();
    writeStored("session", STORED, stringifyJson(visited));
  });
}
