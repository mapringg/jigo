import { setTimeout as sleep } from "node:timers/promises";

import { surfaceOf } from "@e2e-dev/web/engine";
import type { PlaywrightLiveSurface } from "@e2e-dev/web/engine";

import { messageOf } from "./values.ts";
import { chromeBrands, keptEngine } from "./web.ts";

type Context = ReturnType<PlaywrightLiveSurface["context"]>;
type Chromium = NonNullable<ReturnType<Context["browser"]>>;

const HERE = /^(?:(?:[\w-]+\.)*localhost|127(?:\.\d+){3}|\[::1\])$/u;
const BLOCKED = "ERR_PROXY_CONNECTION_FAILED";
const NOBODY = ["http://nobody.invalid/", "https://nobody.invalid/"];

export const isHere = (url: string) => {
  const { protocol, hostname } = new URL(url);
  return !/^(?:https?|wss?):$/u.test(protocol) || HERE.test(hostname);
};

function watcherOf() {
  const underway = new Set<object>();
  const asked = new Set<string>();
  const failed = (what: string, url: string, error = "") => {
    if (!error.includes(BLOCKED)) {
      return;
    }
    const { origin, host, protocol, pathname } = new URL(url);
    const start = origin === "null" ? `${protocol}//${host}` : origin;
    const name = isHere(url)
      ? `${what} ${pathname}, which leads outside`
      : `${what} ${start}${pathname}`;
    if (!asked.has(name)) {
      asked.add(name);
      console.error(
        `Stopped ${name}. A browser test never leaves this computer. Answer this address in the test with browser.route(...), or keep the file in the app.`,
      );
    }
  };
  const watch = async (context: Context) => {
    context.on("request", (request) => {
      if (!isHere(request.url())) {
        underway.add(request);
      }
    });
    context.on("requestfinished", (request) => underway.delete(request));
    context.on("requestfailed", (request) => {
      underway.delete(request);
      failed(request.method(), request.url(), request.failure()?.errorText);
    });
    context.on("page", (page) => {
      page.on("websocket", (socket) => {
        socket.on("socketerror", (error) => {
          failed("WebSocket", socket.url(), error);
        });
      });
    });
    await context.setExtraHTTPHeaders({ "sec-ch-ua": chromeBrands() });
    await context.addInitScript(() => {
      Reflect.deleteProperty(globalThis, "RTCPeerConnection");
      Reflect.deleteProperty(globalThis, "webkitRTCPeerConnection");
    });
  };
  return { underway, asked, watch };
}

async function proveBlocked(chromium: Chromium) {
  const context = await chromium.newContext();
  const page = await context.newPage();
  const seen = [];
  for (const address of NOBODY) {
    seen.push(await page.goto(address).then(() => "an answer", messageOf));
  }
  await context.close();
  const open = seen.find((answer) => !answer.includes(BLOCKED));
  if (open !== undefined) {
    throw new Error(
      `This browser could leave this computer, so no test runs. jigo can hold back only Chromium on Linux, started by web(), and with no proxy in the shell's settings. A made-up address gave: ${open}`,
    );
  }
}

const watched = new WeakMap<Chromium, ReturnType<typeof watcherOf>>();

async function watcherFor(context: Context) {
  const chromium = context.browser();
  if (chromium === null) {
    throw new Error("This browser cannot be watched. Start it with web().");
  }
  const known = watched.get(chromium);
  if (known !== undefined) {
    return known;
  }
  await proveBlocked(chromium);
  const watcher = watcherOf();
  await watcher.watch(context);
  chromium.on("context", (next) => {
    void watcher.watch(next);
  });
  watched.set(chromium, watcher);
  return watcher;
}

export async function watchOutside() {
  const context = surfaceOf(keptEngine())?.context();
  if (context === undefined) {
    throw new Error("This browser cannot be watched. Start it with web().");
  }
  const { underway, asked } = await watcherFor(context);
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
