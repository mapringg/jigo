import { randomUUID } from "node:crypto";

import {
  asksOutside,
  followContext,
  proveRefused,
  runningBrowser,
  settled,
} from "./outside.ts";
import type { Context } from "./outside.ts";
import { keptBrowser } from "./web.ts";

export type KeptPage = Awaited<ReturnType<Context["newPage"]>>;
export type OpenKeptPage = (origin: string) => Promise<KeptPage>;

type Sent = { readonly method: string; readonly url: string };

export const KEEPS_PAGES = {
  channel: "chromium",
  args: ["--autofill-server-url=about:blank"],
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
};

type MayGoOn = (sent: Sent) => boolean;
type Routes = Pick<Context, "route" | "unroute">;
type Handler = Parameters<Routes["route"]>[1];
type Route = Parameters<Handler>[0];

function guarded(route: Route, mayGoOn: MayGoOn) {
  const isPlanned = (change: Partial<Sent> = {}) => {
    const request = route.request();
    return mayGoOn({
      method: change.method ?? request.method(),
      url: new URL(change.url ?? request.url(), request.url()).href,
    });
  };
  const goOn = route.continue.bind(route);
  const ask = route.fetch.bind(route);
  return Object.assign(route, {
    continue: async (change: Parameters<Route["continue"]>[0]) =>
      isPlanned(change) ? goOn(change) : route.abort(),
    fetch: async (change: Parameters<Route["fetch"]>[0]) => {
      if (!isPlanned(change)) {
        throw new Error("This test did not plan this write.");
      }
      return ask(change);
    },
  });
}

function guardRoutes(target: Routes, mayGoOn: MayGoOn) {
  const add = target.route.bind(target);
  const drop = target.unroute.bind(target);
  const own = new Map<Handler, Handler>();
  target.route = async (url, handler, options) => {
    const asks: Handler =
      own.get(handler) ??
      (async (route, request) => {
        await handler(guarded(route, mayGoOn), request);
      });
    own.set(handler, asks);
    return add(url, asks, options);
  };
  target.unroute = async (url, handler) =>
    drop(url, handler && (own.get(handler) ?? handler));
}

async function stopUnplanned(context: Context, mayGoOn: MayGoOn) {
  const add = context.route.bind(context);
  const clear = context.unrouteAll.bind(context);
  const every = new RegExp(`^https?:(?!${randomUUID()})`, "u");
  const watch = async () =>
    add(every, async (route) => {
      const request = route.request();
      const sent = { method: request.method(), url: request.url() };
      await (mayGoOn(sent) ? route.fallback() : route.abort());
    });
  await watch();
  context.unrouteAll = async (options) => {
    await clear(options);
    await watch();
  };
  guardRoutes(context, mayGoOn);
  context.on("page", (page) => {
    guardRoutes(page, mayGoOn);
  });
}

async function prepare(context: Context, mayGoOn: MayGoOn) {
  await followContext(context);
  await stopUnplanned(context, mayGoOn);
  await context.routeWebSocket(/./u, async (socket) => {
    asksOutside(socket.url());
    await socket.close();
  });
  await context.addInitScript(() => {
    globalThis.addEventListener("pageshow", (event) => {
      document.documentElement.dataset.kept = String(
        Reflect.get(event, "persisted"),
      );
    });
  });
}

async function launch() {
  const chromium = await runningBrowser()
    .chromium.browserType()
    .launch(KEEPS_PAGES)
    .catch((error: unknown) => {
      throw new Error(
        "openKeptPage needs the full Chromium, which did not start. Install it with: bun x --no-install e2e-web install chromium",
        { cause: error },
      );
    });
  try {
    await proveRefused(chromium);
  } catch (error) {
    await chromium.close();
    throw error;
  }
  return chromium;
}

export function keptPages(mayGoOn: MayGoOn) {
  const second: { chromium?: ReturnType<typeof launch> } = {};
  return {
    open: async (origin: string) => {
      second.chromium ??= launch();
      const chromium = await second.chromium;
      const { userAgent } = keptBrowser();
      const context = await chromium.newContext({ baseURL: origin, userAgent });
      context.setDefaultTimeout(15_000);
      await prepare(context, mayGoOn);
      return context.newPage();
    },
    close: async () => {
      const chromium = await second.chromium;
      await settled();
      await chromium?.close();
    },
  };
}

export async function pressBack(
  page: KeptPage,
  { to, kept }: { readonly to: string; readonly kept: boolean },
) {
  const address = new URL(to, page.url()).href;
  await page.evaluate(() => {
    document.documentElement.dataset.kept = "still here";
    setTimeout(() => {
      globalThis.history.back();
    }, 0);
  });
  const arrived = page.waitForFunction(
    ([href, isKept]) =>
      location.href === href &&
      document.documentElement.dataset.kept === isKept,
    [address, String(kept)] as const,
  );
  await arrived.catch(async (error: unknown) => {
    const found = await page.evaluate(
      () =>
        `${location.href} with data-kept=${document.documentElement.dataset.kept}`,
    );
    throw new Error(
      `Back must show ${address} with data-kept=${kept}, and showed ${found}.`,
      { cause: error },
    );
  });
}
