import { setTimeout as sleep } from "node:timers/promises";

import { surfaceOf } from "@e2e-dev/web/engine";
import type { PlaywrightLiveSurface } from "@e2e-dev/web/engine";

import { asked } from "./refuse.ts";
import { messageOf } from "./values.ts";
import { chromeBrands, keptEngine } from "./web.ts";

type Context = ReturnType<PlaywrightLiveSurface["context"]>;
type Chromium = NonNullable<ReturnType<Context["browser"]>>;

const HERE = /^(?:(?:[\w-]+\.)*localhost|127\.0\.0\.1|\[::1\])$/u;
const REFUSED = "ERR_SOCKS_CONNECTION_FAILED";
const NOBODY = ["http://nobody.invalid/", "https://nobody.invalid/"];

export const isHere = (url: string) => HERE.test(new URL(url).hostname);

const underway = new Set<object>();

async function prepare(context: Context) {
  context.on("request", (request) => {
    if (request.url().startsWith("http") && !isHere(request.url())) {
      underway.add(request);
    }
  });
  context.on("requestfinished", (request) => underway.delete(request));
  context.on("requestfailed", (request) => underway.delete(request));
  await context.setExtraHTTPHeaders({ "sec-ch-ua": chromeBrands() });
  await context.addInitScript(() => {
    Reflect.deleteProperty(globalThis, "RTCPeerConnection");
    Reflect.deleteProperty(globalThis, "webkitRTCPeerConnection");
  });
}

async function proveRefused(chromium: Chromium) {
  const context = await chromium.newContext();
  const page = await context.newPage();
  const seen = [];
  for (const address of NOBODY) {
    seen.push(await page.goto(address).then(() => "an answer", messageOf));
  }
  await context.close();
  const open = seen.find((answer) => !answer.includes(REFUSED));
  if (open !== undefined) {
    throw new Error(
      `This browser could leave this computer, so no test runs. jigo can hold back only Chromium on Linux, started by web(), and with no proxy in the shell's settings. A made-up address gave: ${open}`,
    );
  }
}

const proven = new WeakSet<Chromium>();

export async function watchOutside() {
  const context = surfaceOf(keptEngine())?.context();
  const chromium = context?.browser() ?? null;
  if (context === undefined || chromium === null) {
    throw new Error("This browser cannot be watched. Start it with web().");
  }
  if (!proven.has(chromium)) {
    await proveRefused(chromium);
    await prepare(context);
    chromium.on("context", (next) => {
      void prepare(next);
    });
    proven.add(chromium);
  }
  underway.clear();
  asked.clear();
  return async () => {
    const deadline = Date.now() + 1000;
    while (underway.size > 0 && Date.now() < deadline) {
      await sleep(20);
    }
    return [...asked];
  };
}
