import type { AnyRouter } from "@tanstack/react-router";
import { z } from "zod/mini";

import { safeParseJson, stringifyJson } from "#/lib/json.ts";
import { readStored, writeStored } from "#/lib/storage.browser.ts";
import { runAfter } from "#/lib/timer.ts";

const placeSchema = z.object({
  left: z.number(),
  top: z.number(),
  isEnd: z.optional(z.boolean()),
});
const placesSchema = z.record(z.string(), placeSchema);
const visitedSchema = z.record(z.string(), placesSchema);

type Place = z.infer<typeof placeSchema>;
type Places = z.infer<typeof placesSchema>;

type NewBox = { path: string; box: Element; place: Place };
type HiddenBox = { path: string; before: Place };

type Search = {
  readonly stop: () => void;
  readonly isOver: () => boolean;
  readonly isWaitingFor: (path: string) => boolean;
  readonly forget: (path: string) => void;
  readonly forgetWhatCouldBeReached: () => void;
};

const STORED = "jigo-places";
const PAGE = ":root";
const PAGE_BOX = "[data-page-box]";
const START: Place = { left: 0, top: 0 };
const LONGEST_WAIT_MS = 10_000;
const STARTS_WITHIN_MS = 300;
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

const isShown = (box: Element) => box.getClientRects().length > 0;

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

function untilItGrew(
  isAway: () => boolean,
  tryAgain: (isStarting: boolean) => boolean,
) {
  const done = new AbortController();
  const { signal } = done;
  let isStarting = true;
  const look = () => {
    if (!signal.aborted && !isAway() && tryAgain(isStarting)) {
      done.abort();
    }
  };
  const waitForStart = () => {
    isStarting = true;
    return runAfter(STARTS_WITHIN_MS, () => {
      isStarting = false;
      look();
    });
  };
  let forgetStart = waitForStart();
  const sizes = new ResizeObserver(look);
  const changes = new MutationObserver(() => {
    forgetStart();
    forgetStart = waitForStart();
    requestAnimationFrame(look);
  });
  sizes.observe(document.body);
  changes.observe(document.body, { childList: true, subtree: true });
  const forget = runAfter(LONGEST_WAIT_MS, () => done.abort());
  signal.addEventListener("abort", () => {
    sizes.disconnect();
    changes.disconnect();
    forgetStart();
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

function goBackTo(
  isAway: () => boolean,
  places: Places,
  hiddenBox: HiddenBox | null,
): Search {
  const waiting = new Map(Object.entries(places));
  const reached = new WeakMap<Element, Place>();
  let toStart = hiddenBox;
  const letGo = waiting.size > 0 ? holdStill() : null;
  const startAtTop = ({ path, before }: HiddenBox) => {
    const box = document.querySelector(path);
    if (box === null || !isShown(box)) {
      return;
    }
    toStart = null;
    if (isAt(box, before) || isCutShort(box, before)) {
      box.scrollTo({ ...START, behavior: "instant" });
    }
  };
  const isDone = (path: string, place: Place, isStarting: boolean) => {
    const box = document.querySelector(path);
    if (box === null || !isShown(box)) {
      return false;
    }
    const last = reached.get(box) ?? START;
    const isMoved = !isAt(box, last) && !isCutShort(box, last);
    const isAtNewEnd = place.isEnd === true && isAtEnd(box);
    if (isMoved && (!isStarting || isAtNewEnd)) {
      return true;
    }
    box.scrollTo({ left: place.left, top: place.top, behavior: "instant" });
    reached.set(box, placeOf(box));
    return !isStarting && isAt(box, place);
  };
  const search = untilItGrew(isAway, (isStarting) => {
    if (toStart !== null) {
      startAtTop(toStart);
    }
    for (const [path, place] of waiting) {
      if (isDone(path, place, isStarting)) {
        waiting.delete(path);
      }
    }
    return waiting.size === 0 && toStart === null;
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
    return mark !== null && isShown(mark) ? mark : null;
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
  const boxes = new Map<string, Element>();
  let newBoxes: NewBox[] = [];
  let pageBox: Element | null = null;
  let shown: Places = {};
  let here: string | null = null;
  let isLeaving = false;
  let drawn: string | null = null;
  let search: Search | null = null;
  const lastMatch = () => router.state.matches.at(-1)?.id ?? null;
  const isAway = () => isLeaving && lastMatch() !== drawn;
  const remember = (path: string, box: Element | null) => {
    if (box === null || here === null || !isShown(box)) {
      return;
    }
    if (!isLeaving) {
      boxes.set(path, box);
    }
    const last = shown[path];
    if (isLeaving && last !== undefined && isCutShort(box, last)) {
      return;
    }
    shown[path] = placeOf(box);
    if (!isLeaving && search?.isWaitingFor(path) !== true) {
      visited[here] = {
        ...visited[here],
        [path]: { ...placeOf(box), isEnd: isAtEnd(box) },
      };
    }
  };
  const rememberAll = () => {
    if (search?.isOver() === true) {
      search.forgetWhatCouldBeReached();
    }
    for (const path of new Set([PAGE, ...boxes.keys()])) {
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
  const boxToStart = () => {
    pageBox = document.querySelector(PAGE_BOX);
    return pageBox;
  };
  const hiddenBoxAt = (box: Element) => {
    const path = pathTo(box);
    return { path, before: shown[path] ?? START };
  };
  Object.assign(router.options, { scrollToTopSelectors: [boxToStart] });
  document.addEventListener("scroll", keep, { capture: true, passive: true });
  router.subscribe("onBeforeLoad", ({ toLocation }) => {
    rememberAll();
    isLeaving = keyOf(toLocation) !== here;
  });
  router.subscribe("onResolved", () => {
    newBoxes = [...boxes].flatMap(([path, old]) => {
      const box = document.querySelector(path);
      return box === null || box === old
        ? []
        : [{ path, box, place: placeOf(box) }];
    });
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
    for (const { path, box, place } of newBoxes) {
      boxes.set(path, box);
      if (!(path in places)) {
        box.scrollTo({ ...place, behavior: "instant" });
      }
    }
    const hiddenBox =
      pageBox === null || isShown(pageBox) ? null : hiddenBoxAt(pageBox);
    newBoxes = [];
    pageBox = null;
    here = key;
    isLeaving = false;
    shown = {};
    const { hash, state } = toLocation;
    const howToMark = state.__hashScrollIntoViewOptions ?? true;
    const isNew = hash !== "" && howToMark !== false && !isKnown;
    search = isNew
      ? goToMark(isAway, hash, howToMark)
      : goBackTo(isAway, places, hiddenBox);
  });
  addEventListener("pagehide", () => {
    rememberAll();
    writeStored("session", STORED, stringifyJson(visited));
  });
}
