import { setTimeout as sleep } from "node:timers/promises";

import { test as base } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

export type AllowWrites = (...writes: readonly string[]) => void;

type Write = { readonly method: string; readonly url: string };

const WRITES = ["POST", "PUT", "PATCH", "DELETE"] as const;
const FORM = /^(?:POST|PUT|PATCH|DELETE) (?:\/|https?:\/\/)\S*$/u;
const HERE = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/u;
const ID = /\/(?:\d+|[\da-f]{24}|[\da-f-]{36})(?=\/|$)/gu;
const STILL = 3;

function matcherOf(write: string) {
  if (!FORM.test(write)) {
    throw new TypeError(
      `allowWrites does not understand ${write}. Write the method and the address, such as "POST /api/notes" or "DELETE /api/notes/:id".`,
    );
  }
  const [wanted = "", address = ""] = write.split(" ");
  const isPath = address.startsWith("/");
  const pattern = new URLPattern(isPath ? { pathname: address } : address);
  return ({ method, url }: Write) =>
    method === wanted &&
    pattern.test(url) &&
    (!isPath || HERE.test(new URL(url).hostname));
}

export const test = base.extend<{ allowWrites: AllowWrites }>({
  allowWrites: [
    async ({ browser }, provide) => {
      const allowed: ((write: Write) => boolean)[] = [];
      const unplanned: string[] = [];
      for (const method of WRITES) {
        await browser.route({ method, url: /^https?:/u }, async (route) => {
          const { url } = route.request;
          if (allowed.some((isAllowed) => isAllowed({ method, url }))) {
            await route.fallback();
            return;
          }
          const { host, hostname, pathname } = new URL(url);
          const write = `${method} ${HERE.test(hostname) ? "" : `https://${host}`}${pathname.replaceAll(ID, "/:id")}`;
          unplanned.push(write);
          console.error(
            `Stopped ${write}. If the test means to send it, name it at the start: allowWrites("${write}").`,
          );
          await route.abort();
        });
      }
      await provide((...writes) => {
        allowed.push(...writes.map((write) => matcherOf(write)));
      });
      expect(
        unplanned,
        "writes that the page sent and this test did not plan",
      ).toEqual([]);
    },
    { auto: true },
  ],
});

function placesOnPage() {
  const endless = new Set<Element>();
  for (const { effect, playState } of document.getAnimations()) {
    if (effect instanceof KeyframeEffect && playState === "running") {
      if (Number.isFinite(effect.getComputedTiming().endTime)) {
        return [{ box: "moving", tag: "an animation" }];
      }
      if (effect.target) {
        endless.add(effect.target);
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
      const sides = [x, y, width, height].map((side) => Math.round(side * 10));
      const [tag] = currentNode.outerHTML.slice(0, 200).split(">");
      places.push({ box: sides.join(" "), tag: `${tag}>` });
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
    const now = await browser.evaluate(placesOnPage);
    const moved = movedIn(now, before);
    if (Date.now() > deadline) {
      throw new Error(
        `This still moved after ${timeout / 1000} seconds: ${moved.at(-1)?.tag ?? "something that is gone now"}`,
      );
    }
    same = moved.length === 0 && now.length === before.length ? same + 1 : 0;
    before = now;
    await sleep(50);
  }
}
