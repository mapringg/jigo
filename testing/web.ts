import { createRequire } from "node:module";

import { web as start } from "@e2e-dev/web/engine";
import type { WebEngine, WebOptions } from "@e2e-dev/web/engine";

import { startRefusing } from "./refuse.ts";
import { isObject } from "./values.ts";

function chromeVersion() {
  const runner = createRequire(import.meta.resolve("@e2e-dev/web/engine"));
  const playwright: unknown = runner("playwright-core");
  const devices = isObject(playwright) ? playwright.devices : undefined;
  const desktop = isObject(devices) ? devices["Desktop Chrome"] : undefined;
  const name = isObject(desktop) ? String(desktop.userAgent) : "";
  const version = /Chrome\/(?<major>\d+)/u.exec(name)?.groups?.major;
  if (version === undefined) {
    throw new Error("playwright-core no longer says which Chrome it starts.");
  }
  return version;
}

type Kept = { engine: WebEngine; brands?: string };
const kept: { browser?: Kept } = {};

export function web(options: WebOptions = {}) {
  Object.assign(process.env, {
    SOCKS_SERVER: startRefusing(),
    no_proxy: "<-loopback>,localhost,.localhost,127.0.0.1,[::1]",
    XDG_CURRENT_DESKTOP: "XFCE",
  });
  const version = chromeVersion();
  const engine = start({
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version}.0.0.0 Safari/537.36`,
    ...options,
  });
  kept.browser = {
    engine,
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
