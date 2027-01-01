import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import { test as base } from "@e2e-dev/web";
import type { Browser, WebRoute } from "@e2e-dev/web";
import { expect } from "e2e";

import { answersFor } from "./answer-api.ts";
import type { AnswerApi } from "./answer-api.ts";
import { keptPages } from "./kept-pages.ts";
import type { OpenKeptPage } from "./kept-pages.ts";
import { launcherStatus } from "./launcher.ts";
import { isHere, watchOutside } from "./outside.ts";
import { isObject } from "./values.ts";

export { pressBack } from "./kept-pages.ts";
export type { AnswerApi } from "./answer-api.ts";
export type { KeptPage } from "./kept-pages.ts";

export type AllowWrites = (...writes: readonly string[]) => void;

type Write = { readonly method: string; readonly url: string };

const WRITES = ["POST", "PUT", "PATCH", "DELETE"] as const;
const FORM = /^(?:POST|PUT|PATCH|DELETE) \/[^\s?#]*$/u;
const ID = /\/(?:\d+|[\da-f]{24}|[\da-f-]{36})(?=\/|$)/gu;
const STILL = 3;
const PAINT =
  /^(?:offset|computedOffset|easing|composite|opacity|visibility|fill|stroke.*|mask.*|background.*|.*color|.*shadow|.*filter)$/iu;

function matcherOf(write: string) {
  if (!FORM.test(write)) {
    throw new TypeError(
      `allowWrites does not understand ${write}. Write the method and the path, such as "POST /api/notes" or "DELETE /api/notes/:id", without an address or a query.`,
    );
  }
  const [wanted = "", pathname = ""] = write.split(" ");
  const pattern = new URLPattern({ pathname });
  return ({ method, url }: Write) => method === wanted && pattern.test(url);
}

const isWrite = (method: string) => WRITES.some((write) => write === method);

const nameOf = ({ method, url }: Write) =>
  `${method} ${new URL(url).pathname.replaceAll(ID, "/:id")}`;

const spelled = ({ method, url }: Write) => ({
  method: method.toUpperCase(),
  url,
});

function guardOf() {
  const allowed: ((write: Write) => boolean)[] = [];
  const unplanned: string[] = [];
  return {
    unplanned,
    allow: (...writes: readonly string[]) => {
      allowed.push(...writes.map((write) => matcherOf(write)));
    },
    mayGoOn: (sent: Write) => {
      const write = spelled(sent);
      if (
        !isWrite(write.method) ||
        !isHere(write.url) ||
        allowed.some((isPlan) => isPlan(write))
      ) {
        return true;
      }
      const name = nameOf(write);
      unplanned.push(name);
      console.error(
        `Stopped ${name}. If the test means to send it, name it at the start: allowWrites("${name}").`,
      );
      return false;
    },
  };
}

type Guard = ReturnType<typeof guardOf>;

const guarded = (route: WebRoute, { mayGoOn }: Guard): WebRoute => ({
  ...route,
  request: route.request,
  continue: async (overrides) => {
    const { url, method } = route.request;
    const sent = spelled({
      url: new URL(overrides?.url ?? url, url).href,
      method: overrides?.method ?? method,
    });
    await (mayGoOn(sent)
      ? route.continue({ ...overrides, ...sent })
      : route.abort());
  },
  fetch: async () => {
    if (!isHere(route.request.url)) {
      throw new Error(
        `route.fetch() would leave this computer for ${new URL(route.request.url).origin}. Answer with route.fulfill(...).`,
      );
    }
    if (!mayGoOn(route.request)) {
      throw new Error("This test did not plan this write.");
    }
    return route.fetch();
  },
});

async function guardedBrowser(browser: Browser, guard: Guard) {
  const every = new RegExp(`^https?:(?!${randomUUID()})`, "u");
  const watch = async () => {
    for (const method of WRITES) {
      await browser.route({ method, url: every }, async (route) => {
        await (guard.mayGoOn(route.request) ? route.fallback() : route.abort());
      });
    }
  };
  await watch();
  const own: Pick<Browser, "route" | "unrouteAll"> = {
    route: async (pattern, handler) =>
      browser.route(pattern, async (route) => handler(guarded(route, guard))),
    unrouteAll: async () => {
      await browser.unrouteAll();
      await watch();
    },
  };
  return new Proxy(browser, {
    get: (all, name): unknown => Reflect.get(name in own ? own : all, name),
  });
}

export type Answers = {
  readonly outside: string | RegExp;
  readonly from: string;
  readonly headers?: (url: string) => Readonly<Record<string, string>>;
};

export async function answerOutside(
  browser: Browser,
  { outside, from, headers: more = () => ({}) }: Answers,
) {
  if (!isHere(from)) {
    throw new Error(
      `answerOutside needs a fake on this computer, and ${from} is not here.`,
    );
  }
  await browser.route(outside, async (route) => {
    const { url, method, headers, postData } = route.request;
    const { pathname, search } = new URL(url);
    const asking = fetch(new URL(pathname + search, from), {
      method,
      headers: { ...headers, ...more(url) },
      redirect: "manual",
      ...(postData !== undefined && { body: postData }),
    });
    const answer = await asking.catch((error: unknown) => {
      throw new Error(`The fake at ${from} did not answer ${method} ${url}.`, {
        cause: error,
      });
    });
    const {
      "content-encoding": _encoding,
      "content-length": _length,
      ...kept
    } = Object.fromEntries(answer.headers);
    const cookies = answer.headers.getSetCookie();
    await route.fulfill({
      status: answer.status,
      headers: {
        ...kept,
        ...(cookies.length > 0 && { "set-cookie": cookies.join("\n") }),
      },
      body: new Uint8Array(await answer.arrayBuffer()),
    });
  });
}

function partsThatDoNotRun() {
  const root = document.querySelector("#root");
  const isReact =
    root !== null || "$_TSR" in globalThis || "__TSR_ROUTER__" in globalThis;
  if (!isReact) {
    return [];
  }
  const ofReact = /^__react(?:Props|Container)\$/u;
  const runs = (part: Node) =>
    Object.keys(part).some((key) => ofReact.test(key));
  const page = root === null ? document.body : (root.firstElementChild ?? root);
  const waiting = runs(page) ? [] : [page];
  const marks = document.createNodeIterator(document, NodeFilter.SHOW_COMMENT);
  for (let mark = marks.nextNode(); mark !== null; mark = marks.nextNode()) {
    const isPart = mark.parentNode !== null && runs(mark.parentNode);
    const parts: Element[] = [];
    let depth = isPart && /^[$&]/u.test(mark.nodeValue ?? "") ? 1 : 0;
    for (let next = mark.nextSibling; next && depth > 0;) {
      if (next instanceof Comment) {
        depth += /^[$&]/u.test(next.data) ? 1 : 0;
        depth -= /^\/[$&]/u.test(next.data) ? 1 : 0;
      } else if (
        next instanceof Element &&
        !next.matches("template, script, style, link")
      ) {
        parts.push(next);
      }
      next = next.nextSibling;
    }
    if (!parts.some((part) => runs(part))) {
      waiting.push(...parts);
    }
  }
  return waiting.map((part) => part.outerHTML.slice(0, 100));
}

const objectOf = (value: unknown) => (isObject(value) ? value : {});

export const test = base
  .extend<{ guard: Guard }>({
    guard: async ({ platform: _platform }, provide) => {
      await provide(guardOf());
    },
  })
  .extend<{ allowWrites: AllowWrites }>({
    app: async ({ app, browser }, provide) => {
      const open: typeof app.open = async (page) => {
        await app.open(page);
        await expect
          .poll(async () => browser.evaluate(partsThatDoNotRun), {
            message:
              "parts of the opened page that do not run yet, so that a press or a text there is lost (to act that early, open the page with browser.goto)",
          })
          .toEqual([]);
      };
      await provide({ ...app, open });
    },
    browser: async ({ browser, guard }, provide) => {
      await provide(await guardedBrowser(browser, guard));
    },
    allowWrites: [
      async ({ browser: _browser, guard }, provide) => {
        const outside = await watchOutside();
        await provide(guard.allow);
        expect(
          await outside(),
          "addresses outside this computer that the page asked for",
        ).toEqual([]);
        expect(
          guard.unplanned,
          "writes that the page sent and this test did not plan",
        ).toEqual([]);
      },
      { auto: true },
    ],
  })
  .extend<{ openKeptPage: OpenKeptPage }>({
    openKeptPage: async ({ allowWrites: _allowWrites, guard }, provide) => {
      const pages = keptPages(guard.mayGoOn);
      try {
        await provide(pages.open);
      } finally {
        await pages.close();
      }
    },
  })
  .extend<{ apiDoor: string; answerApi: AnswerApi }>({
    apiDoor: async ({ platform: _platform }, provide) => {
      const { origins } = await launcherStatus({ parse: objectOf });
      await provide(String(objectOf(origins).apiDoor));
    },
    answerApi: async ({ apiDoor }, provide) => {
      const { answerApi, errors, end } = answersFor(apiDoor);
      try {
        await provide(answerApi);
      } finally {
        await end();
      }
      expect(errors, "errors in the answers of this test").toEqual([]);
    },
  });

function placesOnPage(paint: string) {
  const onlyPaint = new RegExp(paint, "iu");
  const endless = new Set<Element>();
  for (const { effect, playState } of document.getAnimations()) {
    if (effect instanceof KeyframeEffect && playState === "running") {
      const { target, pseudoElement } = effect;
      if (Number.isFinite(effect.getComputedTiming().endTime)) {
        return [{ box: "moving", tag: target?.outerHTML.slice(0, 200) ?? "" }];
      }
      const changes = effect
        .getKeyframes()
        .flatMap((step) => Object.keys(step));
      if (
        target &&
        pseudoElement === null &&
        !changes.every((name) => onlyPaint.test(name))
      ) {
        endless.add(target);
      }
    }
  }
  const walker = document.createTreeWalker(
    document.documentElement,
    NodeFilter.SHOW_ELEMENT,
    (node) =>
      (node instanceof SVGElement && node.ownerSVGElement !== null) ||
      (node instanceof Element && endless.has(node))
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  );
  const places = [];
  while (walker.nextNode()) {
    const { currentNode } = walker;
    if (currentNode instanceof Element) {
      const { x, y, width, height } = currentNode.getBoundingClientRect();
      const { scrollLeft, scrollTop } = currentNode;
      const sides = [x, y, width, height, scrollLeft, scrollTop].map((side) =>
        Math.round(side * 10),
      );
      const tag = currentNode.outerHTML.slice(0, 200);
      places.push({ box: sides.join(" "), tag });
    }
  }
  return places;
}

type Place = { readonly box: string; readonly tag: string };

const movedIn = (now: readonly Place[], before: readonly Place[]) =>
  now.filter(
    ({ box }, index) => box === "moving" || box !== before[index]?.box,
  );

export async function waitUntilStill(
  browser: Browser,
  { timeout = 10_000 }: { readonly timeout?: number } = {},
) {
  const deadline = Date.now() + timeout;
  let before: readonly Place[] = [];
  let same = 0;
  while (same < STILL) {
    const now = await browser.evaluate(placesOnPage, PAINT.source);
    const moved = movedIn(now, before);
    if (Date.now() > deadline) {
      const [tag] = moved.at(-1)?.tag.split(/(?<=>)/u) ?? [];
      throw new Error(
        `This still moved after ${timeout / 1000} seconds: ${tag ?? "something that is gone now"}`,
      );
    }
    same = moved.length === 0 && now.length === before.length ? same + 1 : 0;
    before = now;
    await sleep(50);
  }
}
