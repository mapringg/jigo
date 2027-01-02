import { setTimeout as sleep } from "node:timers/promises";

import { surfaceOf } from "@e2e-dev/web/engine";
import type { PlaywrightLiveSurface } from "@e2e-dev/web/engine";

import { messageOf } from "../values.ts";
import { asked, isNobody, NOBODY, note } from "./refuse.ts";
import { keptBrowser } from "./web.ts";

export type Context = ReturnType<PlaywrightLiveSurface["context"]>;
type Chromium = NonNullable<ReturnType<Context["browser"]>>;

const HERE = /^(?:(?:[\w-]+\.)*localhost|127\.0\.0\.1|\[::1\])$/u;
const REFUSED = "ERR_SOCKS_CONNECTION_FAILED";
const NOT_OURS = "an answer that is not from jigo's own proxy";

export const isHere = (url: string) => HERE.test(new URL(url).hostname);

const underway = new Set<object>();

export async function followContext(context: Context) {
  context.on("request", (request) => {
    if (request.url().startsWith("http") && !isHere(request.url())) {
      underway.add(request);
    }
  });
  context.on("requestfinished", (request) => underway.delete(request));
  context.on("requestfailed", (request) => underway.delete(request));
  const { brands } = keptBrowser();
  if (brands !== undefined) {
    await context.setExtraHTTPHeaders({ "sec-ch-ua": brands });
  }
  await context.addInitScript(() => {
    Reflect.deleteProperty(globalThis, "RTCPeerConnection");
    Reflect.deleteProperty(globalThis, "webkitRTCPeerConnection");
  });
}

export async function proveRefused(chromium: Chromium) {
  for (const address of asked) {
    if (isNobody(address)) {
      asked.delete(address);
    }
  }
  const context = await chromium.newContext();
  const page = await context.newPage();
  const seen = [];
  for (const [scheme, port] of [
    ["http", 80],
    ["https", 443],
  ]) {
    const address = `${scheme}://${NOBODY}/`;
    const answer = await page.goto(address).then(() => "an answer", messageOf);
    const isOurs = asked.has(`${NOBODY}:${port}`);
    seen.push(isOurs ? answer : `${NOT_OURS}: ${answer}`);
  }
  await context.close();
  const open = seen.find(
    (answer) => answer.startsWith(NOT_OURS) || !answer.includes(REFUSED),
  );
  if (open !== undefined) {
    throw new Error(
      `This browser could leave this computer, so no test runs. jigo can hold back only a Chromium that web() starts itself, and only while Playwright takes the proxy that web() gives it. A made-up address gave: ${open}`,
    );
  }
}

const proven = new WeakSet<Chromium>();

export function runningBrowser() {
  const context = surfaceOf(keptBrowser().engine)?.context();
  const chromium = context?.browser() ?? null;
  if (context === undefined || chromium === null) {
    throw new Error("This browser cannot be watched. Start it with web().");
  }
  return { context, chromium };
}

export function asksOutside(address: string) {
  if (!isHere(address)) {
    const { protocol, hostname, port } = new URL(address);
    note(`${hostname}:${port || (protocol === "wss:" ? 443 : 80)}`);
  }
}

export async function settled() {
  const deadline = Date.now() + 1000;
  while (underway.size > 0 && Date.now() < deadline) {
    await sleep(20);
  }
}

export async function watchOutside() {
  const { context, chromium } = runningBrowser();
  if (!proven.has(chromium)) {
    await proveRefused(chromium);
    await followContext(context);
    chromium.on("context", (next) => {
      void followContext(next);
    });
    proven.add(chromium);
  }
  underway.clear();
  asked.clear();
  return async () => {
    await settled();
    return [...asked].filter((address) => !isNobody(address));
  };
}
