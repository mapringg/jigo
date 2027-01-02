import { createRequire } from "node:module";

import { web as start } from "@e2e-dev/web/engine";
import type { WebEngine, WebOptions } from "@e2e-dev/web/engine";

import { isObject } from "../values.ts";
import { startRefusing } from "./refuse.ts";

const SYSTEM =
  process.platform === "darwin"
    ? "Macintosh; Intel Mac OS X 10_15_7"
    : "X11; Linux x86_64";

const HERE = "localhost,.localhost,127.0.0.1,[::1]";

function findPlaywright() {
  const runner = createRequire(import.meta.resolve("@e2e-dev/web/engine"));
  const playwright: unknown = runner("playwright-core");
  const devices = isObject(playwright) ? playwright.devices : undefined;
  const desktop = isObject(devices) ? devices["Desktop Chrome"] : undefined;
  const name = isObject(desktop) ? String(desktop.userAgent) : "";
  const version = /Chrome\/(?<major>\d+)/u.exec(name)?.groups?.major;
  if (!isObject(playwright) || version === undefined) {
    throw new Error("playwright-core no longer says which Chrome it starts.");
  }
  return { playwright, version };
}

type Kept = { engine: WebEngine; userAgent: string; brands?: string };
const kept: { browser?: Kept } = {};

export function web(options: WebOptions = {}) {
  const { playwright, version } = findPlaywright();
  Object.assign(process.env, { no_proxy: HERE, NO_PROXY: HERE });
  Object.assign(playwright, {
    _defaultLaunchOptions: {
      proxy: {
        server: `socks5://${startRefusing()}`,
        bypass: `<-loopback>,${HERE}`,
      },
    },
  });
  const {
    userAgent = `Mozilla/5.0 (${SYSTEM}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`,
  } = options;
  const engine = start({ ...options, userAgent });
  kept.browser = {
    engine,
    userAgent,
    ...(options.userAgent === undefined && {
      brands: `"Google Chrome";v="${version}", "Chromium";v="${version}", "Not/A)Brand";v="8"`,
    }),
  };
  return engine;
}

export function keptBrowser() {
  if (kept.browser === undefined) {
    throw new Error(
      'Take web from "@mapringg/jigo/e2e/web" in e2e.config.ts, so that the test browser stays on this computer.',
    );
  }
  return kept.browser;
}
