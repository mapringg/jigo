import type { AnyRouter } from "@tanstack/react-router";
import { z } from "zod/mini";

import { safeParseJson, stringifyJson } from "#/lib/json.ts";
import { jumpsOfPage, watchHand } from "#/lib/page-jumps.ts";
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

type NewBox = { box: Element; place: Place };
type HiddenBox = { box: Element; before: Place };

type IsByPage = (box: Element, isReplaced: boolean) => boolean;

type Row = { row: Element; top: number };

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
const ROUTER_ID = "data-scroll-restoration-id";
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

function staysOnScreen(row: Element, box: Element) {
  for (
    let each: Element | null = row;
    each !== null && each !== box;
    each = each.parentElement
  ) {
    if (/^(?:fixed|sticky)$/u.test(getComputedStyle(each).position)) {
      return true;
    }
  }
  return false;
}

function middleRowOf(box: Element) {
  const { left, right, top, bottom } = box.getBoundingClientRect();
  const row = document
    .elementsFromPoint(
      (Math.max(left, 0) + Math.min(right, innerWidth)) / 2,
      (Math.max(top, 0) + Math.min(bottom, innerHeight)) / 2,
    )
    .find(
      (each) => each !== box && box.contains(each) && !staysOnScreen(each, box),
    );
  return row === undefined
    ? null
    : { row, top: row.getBoundingClientRect().top };
}

const isStill = ({ row, top }: Row) =>
  row.isConnected && Math.abs(row.getBoundingClientRect().top - top) < 2;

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

function pathByOrder(box: Element): string {
  const { localName, parentElement } = box;
  if (parentElement === null) {
    return PAGE;
  }
  const order = [...parentElement.children].indexOf(box) + 1;
  return `${pathByOrder(parentElement)} > ${localName}:nth-child(${order})`;
}

function routerPathTo(box: Element) {
  const id = box.getAttribute(ROUTER_ID) ?? "";
  return id === "" ? pathByOrder(box) : `[${ROUTER_ID}="${CSS.escape(id)}"]`;
}

function storedPlaces(): Record<string, Places> {
  const text = readStored("session", STORED) ?? "{}";
  const { success, data } = safeParseJson(visitedSchema, text);
  return success ? { ...data } : {};
}

function untilItGrew(
  isAway: () => boolean,
  tryAgain: (isByPage: IsByPage) => boolean,
) {
  const done = new AbortController();
  const { signal } = done;
  const jumps = jumpsOfPage();
  const look = (changed: readonly MutationRecord[] = []) => {
    const isByPage: IsByPage = (box, isReplaced) =>
      jumps.mayMove(box, changed, isReplaced);
    if (!signal.aborted && !isAway() && tryAgain(isByPage)) {
      done.abort();
    }
  };
  const sizes = new ResizeObserver(() => look());
  const changes = new MutationObserver((records) => {
    if (document.readyState === "loading") {
      jumps.stillStarts();
    }
    look(records);
    requestAnimationFrame(() => look());
  });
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
    document.addEventListener(type, () => look(), listen);
  }
  look();
  return done;
}

function goBackTo(
  isAway: () => boolean,
  places: Places,
  hiddenBoxes: readonly HiddenBox[],
): Search {
  const waiting = new Map(Object.entries(places));
  const toStart = new Set(hiddenBoxes);
  const reached = new WeakMap<Element, Place>();
  const rows = new WeakMap<Element, Row>();
  let letGo = waiting.size > 0 ? holdStill() : null;
  const startAtTop = (hidden: HiddenBox) => {
    const { box, before } = hidden;
    if (!isShown(box)) {
      return;
    }
    toStart.delete(hidden);
    if (isAt(box, before) || isCutShort(box, before)) {
      box.scrollTo({ ...START, behavior: "instant" });
    }
  };
  const isLeft = (path: string, place: Place, isByPage: IsByPage) => {
    const box = document.querySelector(path);
    if (box === null) {
      return false;
    }
    const row = rows.get(box);
    const isOwnJump = isByPage(box, row?.row.isConnected !== true);
    const isSameRow = row !== undefined && isStill(row);
    if (isSameRow && isAt(box, place)) {
      return false;
    }
    const last = reached.get(box) ?? START;
    const isMoved = !isAt(box, last) && !isCutShort(box, last);
    const isAtNewEnd = place.isEnd === true && isAtEnd(box);
    if (isMoved && (!isOwnJump || isAtNewEnd || isSameRow)) {
      return true;
    }
    box.scrollTo({ left: place.left, top: place.top, behavior: "instant" });
    reached.set(box, placeOf(box));
    const middle = isAt(box, place) ? middleRowOf(box) : null;
    if (middle !== null) {
      rows.set(box, middle);
    }
    return false;
  };
  const isReached = ([path, place]: [string, Place]) => {
    const box = document.querySelector(path);
    return box !== null && isAt(box, place);
  };
  const search = untilItGrew(isAway, (isByPage) => {
    for (const hidden of toStart) {
      startAtTop(hidden);
    }
    for (const [path, place] of waiting) {
      if (isLeft(path, place, isByPage)) {
        waiting.delete(path);
      }
    }
    if ([...waiting].every((each) => isReached(each))) {
      letGo?.();
      letGo = null;
    }
    return waiting.size === 0 && toStart.size === 0;
  });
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
  const known = new WeakSet<Element>();
  const paths = new Set([PAGE]);
  const routerPaths = new Set<string>();
  let newBoxes: NewBox[] = [];
  let isToStart = false;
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
    known.add(box);
    if (!isLeaving) {
      paths.add(path);
    }
    const last = shown[path];
    if (isLeaving && last !== undefined && isCutShort(box, last)) {
      return;
    }
    const place = { ...placeOf(box), isEnd: isAtEnd(box) };
    shown[path] = place;
    if (!isLeaving && search?.isWaitingFor(path) !== true) {
      visited[here] = { ...visited[here], [path]: place };
    }
  };
  const rememberAll = () => {
    if (search?.isOver() === true) {
      search.forgetWhatCouldBeReached();
    }
    for (const path of paths) {
      remember(path, document.querySelector(path));
    }
  };
  const keep = ({ target }: Event) => {
    const box = target instanceof Element ? target : document.documentElement;
    const path = pathTo(box);
    if (search?.isOver() === true) {
      search.forget(path);
    }
    if (!isLeaving) {
      routerPaths.add(routerPathTo(box));
    }
    remember(path, box);
  };
  const isAsShown = () =>
    Object.entries(shown).every(([path, place]) => {
      const box = document.querySelector(path);
      return box === null || !isShown(box) || isAt(box, place);
    });
  const boxToStart = () => {
    isToStart = true;
    return null;
  };
  const { scrollToTopSelectors = [] } = router.options;
  Object.assign(router.options, {
    scrollToTopSelectors: [...scrollToTopSelectors, boxToStart],
  });
  watchHand();
  document.addEventListener("scroll", keep, { capture: true, passive: true });
  router.subscribe("onBeforeLoad", ({ toLocation }) => {
    rememberAll();
    isLeaving = keyOf(toLocation) !== here;
  });
  router.subscribe("onResolved", () => {
    const found = [...paths, ...routerPaths].map((path) =>
      document.querySelector(path),
    );
    newBoxes = [...new Set(found)]
      .filter((box) => box !== null)
      .filter((box) => !known.has(box))
      .map((box) => ({ box, place: placeOf(box) }));
  });
  router.subscribe("onRendered", ({ toLocation }) => {
    const key = keyOf(toLocation);
    drawn = lastMatch();
    const appeared = newBoxes;
    const startsAtTop = isToStart;
    newBoxes = [];
    isToStart = false;
    if (key === here && search?.isOver() === false) {
      return;
    }
    const places = key === here ? shown : (visited[key] ?? {});
    const isKnown = PAGE in places;
    for (const { box, place } of appeared) {
      if (!(pathTo(box) in places)) {
        box.scrollTo({ ...place, behavior: "instant" });
      }
    }
    if (key === here && isAsShown()) {
      return;
    }
    search?.stop();
    const pageBoxes = startsAtTop
      ? [...document.querySelectorAll(PAGE_BOX)].filter(
          (box) => known.has(box) && !(pathTo(box) in places),
        )
      : [];
    for (const box of pageBoxes) {
      box.scrollTo({ ...START, behavior: "instant" });
    }
    const hiddenBoxes = pageBoxes
      .filter((box) => !isShown(box))
      .map((box) => ({ box, before: shown[pathTo(box)] ?? START }));
    here = key;
    isLeaving = false;
    shown = {};
    const { hash, state } = toLocation;
    const howToMark = state.__hashScrollIntoViewOptions ?? true;
    const isNew = hash !== "" && howToMark !== false && !isKnown;
    search = isNew
      ? goToMark(isAway, hash, howToMark)
      : goBackTo(isAway, places, hiddenBoxes);
  });
  addEventListener("pagehide", () => {
    rememberAll();
    writeStored("session", STORED, stringifyJson(visited));
  });
}
