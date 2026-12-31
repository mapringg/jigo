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
  ignoreDefaultArgs: ["--disable-back-forward-cache"],
};

async function prepare(context: Context, mayGoOn: (sent: Sent) => boolean) {
  await followContext(context);
  await context.route(/^https?:/u, async (route) => {
    const request = route.request();
    const sent = { method: request.method(), url: request.url() };
    await (mayGoOn(sent) ? route.fallback() : route.abort());
  });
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
    .launch(KEEPS_PAGES);
  await proveRefused(chromium);
  return chromium;
}

export function keptPages(mayGoOn: (sent: Sent) => boolean) {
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
  await page.evaluate(() => {
    setTimeout(() => {
      globalThis.history.back();
    }, 0);
  });
  const arrived = page.waitForFunction(
    ([address, isKept]) =>
      location.pathname + location.search === address &&
      document.documentElement.dataset.kept === isKept,
    [to, String(kept)] as const,
  );
  await arrived.catch(async (error: unknown) => {
    const found = await page.evaluate(
      () =>
        `${location.pathname}${location.search} with data-kept=${document.documentElement.dataset.kept}`,
    );
    throw new Error(
      `Back must show ${to} with data-kept=${kept}, and showed ${found}.`,
      { cause: error },
    );
  });
}
