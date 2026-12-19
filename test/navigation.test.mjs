import { deepEqual, equal, match, ok, rejects, throws } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import {
  isChromiumExecutablePresent,
  parseNavigationArgs,
  resolveAppDir,
  resolveScriptCommand,
  shouldRunNavigation,
} from "../core/navigation.mjs";
import { runNavigationTest } from "../web/navigation.mjs";

const jigo = join(import.meta.dirname, "..");
const cli = join(jigo, "bin", "jigo");

test("parseNavigationArgs handles flags, positional base and invalid inputs", () => {
  deepEqual(parseNavigationArgs([]), {
    base: undefined,
    app: undefined,
    script: undefined,
    watch: [],
    force: false,
    help: false,
  });
  deepEqual(
    parseNavigationArgs([
      "origin/develop",
      "--app",
      "apps/web",
      "--script",
      "src/nav.ts",
      "--watch",
      "^custom/",
      "--watch",
      "^extra/",
      "--force",
    ]),
    {
      base: "origin/develop",
      app: "apps/web",
      script: "src/nav.ts",
      watch: ["^custom/", "^extra/"],
      force: true,
      help: false,
    },
  );
  equal(parseNavigationArgs(["--base", "origin/main"]).base, "origin/main");
  equal(parseNavigationArgs(["--help"]).help, true);
  throws(() => parseNavigationArgs(["--nope"]), /Unknown option: --nope/);
  throws(() => parseNavigationArgs(["a", "b"]), /Unexpected argument: b/);
});

test("resolveAppDir prefers explicit app, then apps/web, then repo root", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jigo-nav-app-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  equal(resolveAppDir(dir), ".");
  equal(resolveAppDir(dir, "./apps/site/"), "apps/site");
  mkdirSync(join(dir, "apps", "web"), { recursive: true });
  writeFileSync(join(dir, "apps", "web", "package.json"), "{}\n");
  equal(resolveAppDir(dir), "apps/web");
});

test("shouldRunNavigation matches web, api and shared changes and skips unrelated files", () => {
  equal(shouldRunNavigation(["README.md", "docs/guide.md"], { app: "apps/web" }), false);
  equal(shouldRunNavigation(["apps/web/src/app/page.tsx"], { app: "apps/web" }), true);
  equal(shouldRunNavigation(["apps/web/next.config.mts"], { app: "apps/web" }), true);
  equal(shouldRunNavigation(["apps/api/src/routes.ts"], { app: "apps/web" }), true);
  equal(shouldRunNavigation(["packages/shared/src/types.ts"], { app: "apps/web" }), true);
  equal(shouldRunNavigation(["pnpm-lock.yaml"], { app: "apps/web" }), true);
  equal(shouldRunNavigation(["infra/terraform.tf"], { app: "apps/web" }), false);
  equal(shouldRunNavigation(["infra/terraform.tf"], { app: "apps/web", extraWatch: ["^infra/"] }), true);

  equal(shouldRunNavigation(["README.md"], { app: "." }), false);
  equal(shouldRunNavigation(["src/app/page.tsx"], { app: "." }), true);
  equal(shouldRunNavigation(["next.config.ts"], { app: "." }), true);
});

test("isChromiumExecutablePresent detects full Chromium or headless shell marker", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jigo-nav-chrome-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const execPath = join(dir, "chromium-1260", "chrome-linux64", "chrome");
  equal(isChromiumExecutablePresent(execPath), false);

  const shellDir = join(dir, "chromium_headless_shell-1260");
  mkdirSync(shellDir, { recursive: true });
  writeFileSync(join(shellDir, "INSTALLATION_COMPLETE"), "");
  equal(isChromiumExecutablePresent(execPath), true);

  rmSync(shellDir, { recursive: true, force: true });
  mkdirSync(join(dir, "chromium-1260", "chrome-linux64"), { recursive: true });
  writeFileSync(execPath, "");
  equal(isChromiumExecutablePresent(execPath), true);
});

test("resolveScriptCommand resolves explicit script, workspace script, or default path", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jigo-nav-script-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const web = join(dir, "apps", "web");
  mkdirSync(join(web, "src", "lib"), { recursive: true });
  writeFileSync(join(web, "package.json"), JSON.stringify({ scripts: { "test:navigation": "node src/lib/nav.ts" } }));

  deepEqual(resolveScriptCommand(dir, web, "custom.ts"), { file: process.execPath, args: ["custom.ts"] });
  deepEqual(resolveScriptCommand(dir, web), { file: "pnpm", args: ["run", "test:navigation"] });

  writeFileSync(join(web, "package.json"), "{}");
  throws(() => resolveScriptCommand(dir, web), /No navigation test script found/);
  writeFileSync(join(web, "src", "lib", "navigation.ts"), "");
  deepEqual(resolveScriptCommand(dir, web), { file: process.execPath, args: ["src/lib/navigation.ts"] });
});

test("jigo navigation skips unrelated changes quickly and prints help", (t) => {
  const help = spawnSync(cli, ["navigation", "--help"], { encoding: "utf8" });
  equal(help.status, 0);
  match(help.stdout, /Usage: jigo navigation/);

  const dir = mkdtempSync(join(tmpdir(), "jigo-nav-git-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", args, {
      cwd: dir,
      env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    });
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.com");
  writeFileSync(join(dir, "README.md"), "# Test\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "Init");
  git("checkout", "-q", "-b", "sam/docs-only");
  writeFileSync(join(dir, "README.md"), "# Updated\n");

  const result = spawnSync(cli, ["navigation", "main"], { cwd: dir, encoding: "utf8" });
  equal(result.status, 0);
  match(result.stdout, /Skipping navigation test for unrelated changes/);
});

function createFakeBrowser({
  apiFetchDuringPrefetch = false,
  contentVisibleDuringInstant = false,
  fullReload = false,
  destroyedOnReload = false,
  segmentPrefetch = false,
} = {}) {
  const state = {
    cookiesAdded: [],
    blockedUrls: [],
    allowedUrls: [],
    closed: false,
    contextsClosed: 0,
    nextClosed: false,
  };

  function createNext() {
    return () => ({
      async prepare() {},
      async close() {
        state.nextClosed = true;
      },
      getRequestHandler() {
        return async (req, res) => {
          const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
          if (path === "/items/alpha" && process.env.API_URL) {
            const upstream = await fetch(`${process.env.API_URL}/api/items/alpha`);
            res.statusCode = upstream.status;
            res.setHeader("content-type", "application/json");
            res.end(await upstream.text());
            return;
          }
          res.statusCode = 200;
          res.setHeader("content-type", "text/html");
          res.end("<html><body>ok</body></html>");
        };
      },
    });
  }

  function createChromium() {
    return {
      async launch() {
        return {
          async newContext() {
            return {
              async addCookies(cookies) {
                state.cookiesAdded.push(...cookies);
              },
              async newPage() {
                let routeHandler;
                let prefetchListener;
                let currentUrl = "";
                let skeletonVisible = false;
                let contentVisible = false;
                let detailFetch;

                const page = {
                  setDefaultTimeout() {},
                  async route(_pattern, handler) {
                    routeHandler = handler;
                  },
                  waitForEvent(event, predicate) {
                    equal(event, "requestfinished");
                    return new Promise((resolve) => {
                      prefetchListener = { predicate, resolve };
                    });
                  },
                  async goto(targetUrl) {
                    currentUrl = targetUrl;
                    const origin = new URL(targetUrl).origin;
                    if (routeHandler) {
                      await routeHandler({
                        request: () => ({ url: () => "https://external.example/pixel.gif", headers: () => ({}) }),
                        continue: async () => state.allowedUrls.push("https://external.example/pixel.gif"),
                        abort: async () => state.blockedUrls.push("https://external.example/pixel.gif"),
                      });
                      await routeHandler({
                        request: () => ({ url: () => targetUrl, headers: () => ({}) }),
                        continue: async () => state.allowedUrls.push(targetUrl),
                        abort: async () => state.blockedUrls.push(targetUrl),
                      });
                    }
                    const dest = `${origin}/items/alpha?_rsc=1`;
                    if (apiFetchDuringPrefetch && process.env.API_URL) {
                      void fetch(`${process.env.API_URL}/api/items/alpha`).catch(() => {});
                      return;
                    }
                    if (prefetchListener) {
                      const req = {
                        url: () => dest,
                        headers: () =>
                          segmentPrefetch
                            ? { "next-router-prefetch": "1", "next-router-segment-prefetch": "/_tree" }
                            : { "next-router-prefetch": "1" },
                      };
                      if (prefetchListener.predicate(req)) prefetchListener.resolve(req);
                    }
                  },
                  locator(selector) {
                    const isSkeleton = selector.includes("aria-hidden");
                    const isContent = selector === "article";
                    const loc = {
                      first() {
                        return loc;
                      },
                      async waitFor() {
                        if (isContent && detailFetch) await detailFetch;
                      },
                      async click() {
                        const origin = new URL(currentUrl).origin;
                        currentUrl = `${origin}/items/alpha`;
                        skeletonVisible = true;
                        contentVisible = contentVisibleDuringInstant;
                      },
                      async isVisible() {
                        if (isSkeleton) return skeletonVisible;
                        if (isContent) return contentVisible;
                        return true;
                      },
                    };
                    return loc;
                  },
                  async evaluateHandle() {
                    return {
                      async evaluate() {
                        if (destroyedOnReload) throw new Error("Execution context was destroyed");
                        return !fullReload;
                      },
                    };
                  },
                  async waitForURL(expected) {
                    equal(currentUrl, expected);
                  },
                  triggerDetailLoad() {
                    if (!process.env.API_URL) {
                      skeletonVisible = false;
                      contentVisible = true;
                      return;
                    }
                    detailFetch = fetch(`${new URL(currentUrl).origin}/items/alpha`).then(() => {
                      skeletonVisible = false;
                      contentVisible = true;
                    });
                  },
                };
                return page;
              },
              async close() {
                state.contextsClosed += 1;
              },
            };
          },
          async close() {
            state.closed = true;
          },
        };
      },
    };
  }

  async function instant(page, fn) {
    await fn();
    page.triggerDetailLoad();
  }

  return { state, modules: { next: createNext(), chromium: createChromium(), instant } };
}

const ITEM_API = {
  envVar: "API_URL",
  handle(_req, { path, hold }) {
    if (path === "/api/items/alpha") return hold({ body: { id: "alpha" } });
    return { status: 404, body: {} };
  },
};

const ITEM_ROUTE = {
  name: "Item",
  from: "/items",
  to: "/items/alpha",
  skeleton: 'main > div[aria-hidden="true"]',
  content: "article",
};

test("runNavigationTest runs loopback API, blocks external requests, verifies prefetch, skeleton and release", async () => {
  const { state, modules } = createFakeBrowser();
  const logs = [];
  let afterReleaseCalled = false;
  const previousApiUrl = process.env.API_URL;
  process.env.API_URL = "http://previous.invalid";

  try {
    const result = await runNavigationTest({
      modules,
      cookies: [{ name: "session", value: "token-123" }],
      api: ITEM_API,
      routes: [
        {
          ...ITEM_ROUTE,
          content: (page) => page.locator("article"),
          afterRelease: async () => {
            afterReleaseCalled = true;
          },
        },
      ],
      log: (line) => logs.push(line),
    });

    equal(result.routes.length, 1);
    equal(result.routes[0].name, "Item");
    equal(afterReleaseCalled, true);
    equal(state.closed, true);
    equal(state.nextClosed, true);
    equal(state.contextsClosed, 1);
    deepEqual(state.blockedUrls, ["https://external.example/pixel.gif"]);
    equal(state.allowedUrls.length, 1);
    equal(state.cookiesAdded.length, 1);
    equal(state.cookiesAdded[0].name, "session");
    ok(state.cookiesAdded[0].url.startsWith("http://127.0.0.1:"));
    equal(process.env.API_URL, "http://previous.invalid");
    ok(logs.some((line) => line.startsWith("startup ")));
    ok(logs.some((line) => line.includes("Item navigation passed")));
  } finally {
    if (previousApiUrl === undefined) delete process.env.API_URL;
    else process.env.API_URL = previousApiUrl;
  }
});

test("runNavigationTest fails immediately when idle prefetch fetches held detail data", async () => {
  const { state, modules } = createFakeBrowser({ apiFetchDuringPrefetch: true });
  await rejects(
    () => runNavigationTest({ modules, api: ITEM_API, routes: [ITEM_ROUTE], log: () => {} }),
    /Idle Item link fetched detail data/,
  );
  equal(state.closed, true);
  equal(state.nextClosed, true);
});

test("runNavigationTest fails when final content renders during instant transition or document reloads", async () => {
  for (const [options, expected] of [
    [{ contentVisibleDuringInstant: true }, /rendered final content during instant transition/],
    [{ fullReload: true }, /triggered a full document reload/],
    [{ destroyedOnReload: true }, /triggered a full document reload/],
  ]) {
    const fake = createFakeBrowser(options);
    await rejects(() => runNavigationTest({ modules: fake.modules, routes: [ITEM_ROUTE], log: () => {} }), expected);
    equal(fake.state.closed, true);
  }
});

test("runNavigationTest accepts PPR segment prefetch headers and omits path on url cookies", async () => {
  const { state, modules } = createFakeBrowser({ segmentPrefetch: true });
  await runNavigationTest({
    modules,
    cookies: [{ name: "session", value: "tok", path: "/" }],
    api: ITEM_API,
    routes: [ITEM_ROUTE],
    log: () => {},
  });
  equal("path" in state.cookiesAdded[0], false);
  ok(state.cookiesAdded[0].url.startsWith("http://127.0.0.1:"));
});

test("web/navigation.d.ts typechecks strictly with next, playwright and @next/playwright shapes", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jigo-nav-types-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(
    join(dir, "stubs.d.ts"),
    [
      'declare module "node:http" {',
      "  export interface IncomingMessage { url?: string; }",
      "  export interface ServerResponse { statusCode: number; }",
      "}",
      'declare module "next" {',
      '  import type { IncomingMessage, ServerResponse } from "node:http";',
      "  interface NextServer {",
      "    prepare(): Promise<void>;",
      "    close(): Promise<void>;",
      "    getRequestHandler(): (req: IncomingMessage, res: ServerResponse, parsedUrl?: unknown) => Promise<void>;",
      "  }",
      "  export default function next(options: { dev?: boolean; dir?: string }): NextServer;",
      "}",
      'declare module "playwright" {',
      "  export interface Locator {",
      "    waitFor(options?: { timeout?: number }): Promise<void>;",
      "    click(options?: { timeout?: number }): Promise<void>;",
      "    isVisible(): Promise<boolean>;",
      "    first(): Locator;",
      "  }",
      "  export interface Page {",
      "    setDefaultTimeout(timeout: number): void;",
      "    route(url: string, handler: (route: { request(): { url(): string; headers(): Record<string, string> }; continue(): Promise<void>; abort(): Promise<void> }) => Promise<void> | void): Promise<void>;",
      "    waitForEvent(event: 'requestfinished', predicate?: (req: { url(): string; headers(): Record<string, string> }) => boolean): Promise<unknown>;",
      "    goto(url: string): Promise<unknown>;",
      "    locator(selector: string): Locator;",
      "    getByText(text: string): Locator;",
      "    evaluateHandle(fn: () => unknown): Promise<{ evaluate<T>(fn: (v: unknown) => T): Promise<T> }>;",
      "    waitForURL(url: string): Promise<void>;",
      "  }",
      "  export interface BrowserContext {",
      "    addCookies(cookies: Array<{ name: string; value: string; url?: string; domain?: string; path?: string }>): Promise<void>;",
      "    newPage(): Promise<Page>;",
      "    close(): Promise<void>;",
      "  }",
      "  export interface Browser { newContext(): Promise<BrowserContext>; close(): Promise<void>; }",
      "  export const chromium: { launch(): Promise<Browser> };",
      "}",
      'declare module "@next/playwright" {',
      '  import type { Page } from "playwright";',
      "  export function instant<T>(page: Page, fn: () => Promise<T>): Promise<T>;",
      "}",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "consumer.ts"),
    [
      'import { instant } from "@next/playwright";',
      'import next from "next";',
      'import { chromium } from "playwright";',
      'import { runNavigationTest } from "@mapringg/jigo/web/navigation";',
      "await runNavigationTest({",
      "  modules: { next, chromium, instant },",
      '  cookies: [{ name: "session", value: "tok" }],',
      "  api: {",
      '    envVar: "API_URL",',
      "    handle(_req, { path, hold }) {",
      '      if (path === "/api/items/alpha") return hold({ body: { id: "alpha" } });',
      "      return { status: 404, body: {} };",
      "    },",
      "  },",
      "  routes: [{",
      '    name: "Item",',
      '    from: "/items",',
      '    to: "/items/alpha",',
      '    skeleton: "main > div",',
      '    content: (page) => page.getByText("Ready"),',
      "  }],",
      "});",
    ].join("\n"),
  );
  writeFileSync(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: join(jigo, "typescript", "tsconfig.json"),
      compilerOptions: {
        paths: {
          "@mapringg/jigo/web/navigation": [join(jigo, "web", "navigation.d.ts")],
        },
      },
      include: ["stubs.d.ts", "consumer.ts"],
    }),
  );
  const tsrs = join(jigo, "node_modules", ".bin", "tsrs");
  const result = spawnSync(tsrs, ["-p", join(dir, "tsconfig.json")], { encoding: "utf8" });
  equal(result.status, 0, result.stdout + result.stderr);
});
