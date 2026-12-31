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
  readonly forget: (path: string) => void;
  readonly forgetWhatCouldBeReached: () => void;
};

const STORED = "jigo-places";
const PAGE = ":root";
const START: Place = { left: 0, top: 0 };
const LONGEST_WAIT_MS = 10_000;
const BY_PERSON = ["wheel", "touchstart", "pointerdown", "keydown"];
const MOVES_NOTHING = /^(?:F\d+|Control|Shift|Alt|AltGraph|Meta)$/u;
const MOVES_THE_PAGE = /^(?:Home|End|Page|Arrow)/u;

const placeOf = ({ scrollLeft: left, scrollTop: top }: Element) => ({
  left,
  top,
});

const isAt = (box: Element, { left, top }: Place) =>
  Math.abs(box.scrollLeft - left) < 2 && Math.abs(box.scrollTop - top) < 2;

const isAtEnd = (box: Element) =>
  box.scrollTop + box.clientHeight > box.scrollHeight - 2;

const hasRoomFor = (box: Element | null, { left, top }: Place) =>
  box !== null &&
  box.scrollHeight - box.clientHeight > top - 2 &&
  box.scrollWidth - box.clientWidth > left - 2;

const isCutShort = (box: Element, { left, top }: Place) =>
  isAtEnd(box) && box.scrollTop <= top && box.scrollLeft <= left;

const isShortcut = (event: Event) =>
  event instanceof KeyboardEvent &&
  !MOVES_THE_PAGE.test(event.key) &&
  (event.ctrlKey || event.metaKey || MOVES_NOTHING.test(event.key));

function holdStill() {
  const sheet = new CSSStyleSheet();
  sheet.insertRule("* { overflow-anchor: none !important; }");
  document.adoptedStyleSheets.push(sheet);
  return () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter(
      (each) => each !== sheet,
    );
  };
}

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

function untilItGrew(isAway: () => boolean, tryAgain: () => boolean) {
  const done = new AbortController();
  const { signal } = done;
  const look = () => {
    if (!signal.aborted && !isAway() && tryAgain()) {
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
  const listen = { capture: true, passive: true, signal };
  const leaveToPerson = (event: Event) => {
    if (!isShortcut(event)) {
      done.abort();
    }
  };
  for (const type of BY_PERSON) {
    addEventListener(type, leaveToPerson, listen);
  }
  for (const type of ["scroll", "load"]) {
    document.addEventListener(type, look, listen);
  }
  look();
  return done;
}

function goBackTo(isAway: () => boolean, places: Places): Search {
  const waiting = new Map(Object.entries(places));
  const reached = new WeakMap<Element, Place>();
  let isFirstLook = true;
  const letGo = waiting.size > 0 ? holdStill() : null;
  const isDone = (path: string, place: Place) => {
    const box = document.querySelector(path);
    if (box === null) {
      return false;
    }
    const last = reached.get(box) ?? (isFirstLook ? placeOf(box) : START);
    if (!isAt(box, last) && !isCutShort(box, last)) {
      return true;
    }
    box.scrollTo({ ...place, behavior: "instant" });
    reached.set(box, placeOf(box));
    return isAt(box, place);
  };
  const search = untilItGrew(isAway, () => {
    for (const [path, place] of waiting) {
      if (isDone(path, place)) {
        waiting.delete(path);
      }
    }
    isFirstLook = false;
    return waiting.size === 0;
  });
  if (search.signal.aborted) {
    letGo?.();
  }
  search.signal.addEventListener("abort", () => letGo?.());
  return {
    stop: () => search.abort(),
    isOver: () => search.signal.aborted,
    isWaitingFor: (path) => waiting.has(path),
    forget: (path) => waiting.delete(path),
    forgetWhatCouldBeReached: () => {
      for (const [path, place] of waiting) {
        if (hasRoomFor(document.querySelector(path), place)) {
          waiting.delete(path);
        }
      }
    },
  };
}

function goToMark(
  isAway: () => boolean,
  hash: string,
  options: boolean | ScrollIntoViewOptions,
): Search {
  const start = placeOf(document.documentElement);
  let isWaiting = true;
  const shownMark = () => {
    const mark = document.querySelector(`#${CSS.escape(hash)}`);
    return mark !== null && mark.getClientRects().length > 0 ? mark : null;
  };
  const search = untilItGrew(isAway, () => {
    if (!isAt(document.documentElement, start)) {
      isWaiting = false;
      return true;
    }
    const mark = shownMark();
    if (mark === null) {
      return false;
    }
    mark.scrollIntoView(options);
    isWaiting = false;
    return true;
  });
  return {
    stop: () => search.abort(),
    isOver: () => search.signal.aborted,
    isWaitingFor: () => isWaiting,
    forget: () => {
      isWaiting = false;
    },
    forgetWhatCouldBeReached: () => {
      isWaiting &&= shownMark() === null;
    },
  };
}

const keyOf = ({ state, href }: AnyRouter["latestLocation"]) =>
  state.__TSR_key ?? href;

export function keepPlace(router: AnyRouter) {
  if (typeof document === "undefined") {
    return;
  }
  const visited = storedPlaces();
  let shown: Places = {};
  let here: string | null = null;
  let isLeaving = false;
  let drawn: string | null = null;
  let search: Search | null = null;
  const lastMatch = () => router.state.matches.at(-1)?.id ?? null;
  const isAway = () => isLeaving && lastMatch() !== drawn;
  const remember = (path: string, box: Element | null) => {
    if (box === null || here === null) {
      return;
    }
    const last = shown[path];
    if (isLeaving && last !== undefined && isCutShort(box, last)) {
      return;
    }
    shown[path] = placeOf(box);
    if (!isLeaving && search?.isWaitingFor(path) !== true) {
      visited[here] = { ...visited[here], [path]: placeOf(box) };
    }
  };
  const rememberAll = () => {
    if (search?.isOver() === true) {
      search.forgetWhatCouldBeReached();
    }
    const known = here === null ? {} : visited[here];
    for (const path of new Set([PAGE, ...Object.keys(known ?? {})])) {
      remember(path, document.querySelector(path));
    }
  };
  const keep = ({ target }: Event) => {
    const box = target instanceof Element ? target : document.documentElement;
    const path = pathTo(box);
    if (search?.isOver() === true) {
      search.forget(path);
    }
    remember(path, box);
  };
  document.addEventListener("scroll", keep, { capture: true, passive: true });
  router.subscribe("onBeforeLoad", ({ toLocation }) => {
    rememberAll();
    isLeaving = keyOf(toLocation) !== here;
  });
  router.subscribe("onRendered", ({ toLocation }) => {
    const key = keyOf(toLocation);
    drawn = lastMatch();
    if (key === here && search?.isOver() === false) {
      return;
    }
    search?.stop();
    const places = key === here ? shown : (visited[key] ?? {});
    const isKnown = PAGE in places;
    here = key;
    isLeaving = false;
    shown = {};
    const { hash, state } = toLocation;
    const howToMark = state.__hashScrollIntoViewOptions ?? true;
    const isNew = hash !== "" && howToMark !== false && !isKnown;
    search = isNew
      ? goToMark(isAway, hash, howToMark)
      : goBackTo(isAway, places);
  });
  addEventListener("pagehide", () => {
    rememberAll();
    writeStored("session", STORED, stringifyJson(visited));
  });
}
