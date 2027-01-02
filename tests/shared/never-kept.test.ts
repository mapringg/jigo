import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { NEVER_KEPT } from "../../src/shared/never-kept.ts";
import { KEEPS_PAGES } from "../../tools/browser/kept-pages.ts";
import { tree } from "../tree.ts";
import { linkModules } from "./linked-modules.ts";
import { noteReturns, picturesDuring } from "./pictures.ts";

const JIGO = path.join(import.meta.dirname, "../..");
const SHARED = path.join(JIGO, "src/shared");
const PAGE = { "content-type": "text/html" };
const PRIVATE = { ...PAGE, "cache-control": "private, no-store" };

const SAFE = {
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

const LIFF = {
  "package.json": '{ "type": "module", "imports": { "#/*": "./src/*" } }',
  "vite.config.ts":
    'import { liffConfig } from "./src/lib/liff-config.ts";\nexport default liffConfig();\n',
  "index.html":
    '<!doctype html><html lang="en"><head><title>Notes</title></head><body style="margin:0"><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
  ...Object.fromEntries(
    readdirSync(SHARED).map((name) => [
      `src/lib/${name}`,
      readFileSync(path.join(SHARED, name), "utf8"),
    ]),
  ),
  "src/routes/__root.tsx":
    'import { createRootRoute } from "@tanstack/react-router";\nexport const Route = createRootRoute();\n',
  "src/app.css": "body { color: black; }",
  "src/main.tsx": `
    import "./app.css";
    import { createApiFetch } from "#/lib/api-client.ts";
    const answer = await createApiFetch({ address: "" })("/api/who", { cache: undefined });
    const name = await answer.text();
    const root = document.querySelector("#root");
    root.textContent = name;
    root.style.cssText = "height:400px;background:" + (name === "Anna" ? "rgb(255,0,0)" : "white");`,
};

function build(files: Record<string, string>) {
  const cwd = tree(files);
  linkModules(cwd);
  const built = spawnSync(
    process.execPath,
    ["--bun", "node_modules/vite/bin/vite.js", "build"],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NODE_ENV: "production" },
    },
  );
  return { ...built, folder: path.join(cwd, "dist") };
}

const WHOLE = "z.object({ VITE_API_URL: url }).parse(import.meta.env)";

const buildWith = (settings: string, check = WHOLE) => {
  const { status, stdout, stderr } = build({
    ...LIFF,
    ".env.production": settings,
    "src/lib/env.ts": `
      import { z } from "zod/mini";
      const url = z.url({ protocol: /^https?$/u });
      export const env = ${check};`,
  });
  return { status, said: stdout + stderr };
};

function headersFor(folder: string, pathname: string) {
  const rules = readFileSync(path.join(folder, "_headers"), "utf8")
    .trim()
    .split("\n\n")
    .map((rule) => rule.split("\n").map((line) => line.trim()));
  const [, ...headers] =
    rules.find(([pattern = ""]) => pattern === pathname || pattern === "/*") ??
    [];
  return Object.fromEntries(
    headers.map((header) => {
      const [name = "", value = ""] = header.split(": ");
      return [name, value];
    }),
  );
}

const goTo = (location: string, cookie: string) =>
  new Response(null, {
    status: 302,
    headers: { location, "set-cookie": `${cookie}; HttpOnly; path=/` },
  });

const drawn = (name: string) =>
  `<body style="margin:0"><div style="height:400px;background:${name === "Anna" ? "rgb(255,0,0)" : "white"}">${name}</div>`;

test("no way to leave a page lets Back show it to the next person, in a LIFF app or before a web page runs", async () => {
  expect.hasAssertions();
  const { status, stdout, stderr, folder } = build(LIFF);
  expect(status, stdout + stderr).toBe(0);
  const now = { name: "Anna", start: "" };
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: async ({ url }) => {
      const { pathname } = new URL(url);
      switch (pathname) {
        case "/api/who": {
          return new Response(now.name);
        }
        case "/login": {
          return goTo("/callback", "check=1");
        }
        case "/callback": {
          return goTo(now.start, "session=anna");
        }
        case "/signout": {
          return goTo("/away", "session=; max-age=0");
        }
        case "/away": {
          return new Response("<body>another page", { headers: PAGE });
        }
        case "/favicon.ico": {
          return new Response(null, { status: 404 });
        }
        case "/never.js": {
          await Bun.sleep(60_000);
          return new Response("");
        }
        case "/web": {
          return new Response(
            `<head><script>${NEVER_KEPT}</script></head>${drawn(now.name)}<script async src="/never.js"></script>`,
            { headers: PRIVATE },
          );
        }
        case "/plain": {
          return new Response(drawn(now.name), { headers: PRIVATE });
        }
        default: {
          const file = path.join(folder, pathname);
          const isFile = pathname !== "/" && existsSync(file);
          return new Response(
            Bun.file(isFile ? file : path.join(folder, "index.html")),
            {
              headers: headersFor(folder, pathname),
            },
          );
        }
      }
    },
  });
  const browser = await chromium.launch(KEEPS_PAGES);
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  const comeBack = async (start: string, first: string, leave: string) => {
    Object.assign(now, { name: "Anna", start });
    const context = await browser.newContext({ baseURL: web.url.origin });
    context.setDefaultTimeout(5000);
    const page = await context.newPage();
    await noteReturns(page);
    await page.goto(first, { waitUntil: "commit" });
    await page.getByText("Anna").waitFor();
    await page.waitForTimeout(300);
    await page.evaluate(
      `void setTimeout(() => { location.href = ${JSON.stringify(leave)}; }, 20)`,
    );
    await page.getByText("another page").waitFor();
    await page.waitForTimeout(300);
    Object.assign(now, { name: "Bert" });
    const areRed = await picturesDuring(page, async () => {
      await page.evaluate("void setTimeout(() => history.back(), 50)");
      await page.waitForURL(`**${start}`, { waitUntil: "commit" });
      await page.waitForTimeout(500);
    });
    const returns = await page.evaluate<string>(
      'sessionStorage.getItem("returns")',
    );
    await context.close();
    return {
      wasKept: returns.includes(`${start} true`),
      isShown: areRed.includes(true),
    };
  };
  const ways = [
    ["itself", "/away"],
    ["/login", "/away"],
    ["/login", "/signout"],
  ] as const;
  const seen: unknown[] = [];
  for (const start of ["/web", "/", "/notes/7"]) {
    for (const [first, leave] of ways) {
      const back = await comeBack(
        start,
        first === "itself" ? start : first,
        leave,
      );
      seen.push([start, first, leave, back]);
    }
  }
  expect(seen).toStrictEqual(
    ["/web", "/", "/notes/7"].flatMap((start) =>
      ways.map((way) => [start, ...way, { wasKept: false, isShown: false }]),
    ),
  );
  await expect(comeBack("/plain", "/login", "/signout")).resolves.toStrictEqual(
    {
      wasKept: true,
      isShown: true,
    },
  );
  const files = readdirSync(path.join(folder, "assets"));
  expect(files.map((name) => path.extname(name)).toSorted()).toStrictEqual([
    ".css",
    ".js",
  ]);
  expect(
    [...files, "gone.js"].map((name) => headersFor(folder, `/assets/${name}`)),
  ).toStrictEqual([
    ...files.map(() => ({
      "Cache-Control": "public, max-age=31536000, immutable",
      ...SAFE,
    })),
    { "Cache-Control": "private, no-store", ...SAFE },
  ]);
}, 60_000);

test("a LIFF app with very many files still sends no-store with each page", () => {
  expect.hasAssertions();
  const many = Array.from({ length: 120 }, (_, index) => `part${index}`);
  const { status, stdout, stderr, folder } = build({
    ...LIFF,
    ...Object.fromEntries(
      many.map((name) => [`src/${name}.ts`, `export default "${name}";\n`]),
    ),
    "src/main.tsx": many.map((name) => `void import("./${name}.ts");`).join(""),
  });
  expect(status, stdout + stderr).toBe(0);
  expect(readdirSync(path.join(folder, "assets")).length).toBeGreaterThan(100);
  const rules = readFileSync(path.join(folder, "_headers"), "utf8");
  expect(rules.match(/^\//gmu)).toHaveLength(91);
  expect(headersFor(folder, "/notes/7")).toStrictEqual({
    "Cache-Control": "private, no-store",
    ...SAFE,
  });
});

test("a LIFF app with headers of its own hears that liffConfig writes them", () => {
  expect.hasAssertions();
  const { status, stdout, stderr } = build({
    ...LIFF,
    "public/_headers": "/*\n  X-Own: 1\n",
  });
  expect(status).not.toBe(0);
  expect(stdout + stderr).toContain("Delete public/_headers");
});

test("a LIFF app with a missing or wrong setting does not build, and hears its name but not its value", () => {
  expect.hasAssertions();
  const right = buildWith("VITE_API_URL=https://api.example.com\n");
  expect(right.status, right.said).toBe(0);
  const wrong = "VITE_API_URL=secret-host:4000\n";
  for (const [settings, reason, check] of [
    ["", "VITE_API_URL"],
    [wrong, "VITE_API_URL"],
    [wrong, "Invalid URL", "url.parse(import.meta.env.VITE_API_URL)"],
    [wrong, "location is not defined", "location.hostname"],
    [wrong, "its check failed", "new URL(`//${import.meta.env.VITE_API_URL}`)"],
  ] as const) {
    const { status, said } = buildWith(settings, check);
    expect(status).toBe(1);
    expect(said).toContain(`Missing or wrong in src/lib/env.ts: ${reason}`);
    expect(said).not.toContain("secret-host");
  }
});

test("text that a person typed is not put back into the form for the next one", async () => {
  expect.hasAssertions();
  const now = { name: "Anna" };
  const form = (script: string) =>
    new Response(
      `<head>${script}</head><body><p>${now.name}</p><input id="line" autocomplete="name"><textarea></textarea><select><option>one<option>two</select><input id="box" type="checkbox"></body>`,
      { headers: PRIVATE },
    );
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    routes: {
      "/form": () => form(`<script>${NEVER_KEPT}</script>`),
      "/plain": () => form(""),
      "/signout": () => goTo("/away", "session=; max-age=0"),
      "/away": () => new Response("<body>another page", { headers: PAGE }),
    },
  });
  const browser = await chromium.launch(KEEPS_PAGES);
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  const comeBack = async (address: string, moves = "", steps = 1) => {
    now.name = "Anna";
    const context = await browser.newContext({ baseURL: web.url.origin });
    context.setDefaultTimeout(5000);
    await context.addCookies([
      { name: "session", value: "anna", url: web.url.origin, httpOnly: true },
    ]);
    const page = await context.newPage();
    await page.goto(address);
    await page.locator("#line").fill("Anna's line");
    await page.locator("textarea").fill("Anna's text");
    await page.locator("select").selectOption("two");
    await page.locator("#box").check();
    await page.evaluate(`{ ${moves} }`);
    await page.waitForTimeout(50);
    const names = await page.evaluate(
      '[...document.querySelectorAll("input, textarea, select")].map((field) => field.getAttribute("autocomplete"))',
    );
    expect(names).toStrictEqual(["name", null, null, null]);
    await page.evaluate(
      "void setTimeout(() => { location.href = '/signout'; }, 20)",
    );
    await page.getByText("another page").waitFor();
    now.name = "Bert";
    await page.evaluate(`void setTimeout(() => history.go(-${steps}), 50)`);
    await page.getByText("Bert").waitFor();
    await page.waitForLoadState();
    await page.waitForTimeout(200);
    const found = await page.evaluate(
      '[...document.querySelectorAll("input, textarea, select")].map((field) => field.type === "checkbox" ? field.checked : field.value)',
    );
    await context.close();
    return found;
  };
  const typed = ["Anna's line", "Anna's text", "two", true];
  const push = 'history.pushState(null, "", "?more");';
  await expect(comeBack("/plain")).resolves.toStrictEqual(typed);
  await expect(comeBack("/plain", push, 2)).resolves.toStrictEqual(typed);
  for (const [moves, steps] of [
    ["", 1],
    [push, 2],
    [push + push, 3],
    ['location.hash = "more";', 2],
  ] as const) {
    await expect(comeBack("/form", moves, steps)).resolves.toStrictEqual([
      "",
      "",
      "one",
      false,
    ]);
  }
});

test("a field keeps the autocomplete that the app gives it while the address changes", async () => {
  expect.hasAssertions();
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () =>
      new Response(
        `<head><script>${NEVER_KEPT}</script></head><body><input id="own" autocomplete="name"><input id="none"><input id="code"><input id="password" autocomplete="current-password"><input id="closed" autocomplete="name">`,
        { headers: PRIVATE },
      ),
  });
  const browser = await chromium.launch();
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  const page = await browser.newPage();
  await page.goto(web.url.origin);
  for (const again of ["", 'history.pushState(null, "", "?again");']) {
    const found = await page.evaluate(`(async () => {
      const [, , code, password, closed] = document.querySelectorAll("input");
      history.pushState(null, "", "?more");
      code.autocomplete = "one-time-code";
      password.autocomplete = "new-password";
      closed.autocomplete = "off";
      ${again}
      await new Promise((resolve) => setTimeout(resolve, 50));
      return [...document.querySelectorAll("input")].map((field) => field.getAttribute("autocomplete"));
    })()`);
    expect(found).toStrictEqual([
      "name",
      null,
      "one-time-code",
      "new-password",
      "off",
    ]);
    await page.reload();
  }
});

test("a page that Back shows again goes to the start page when it hears of a log-out just then", async () => {
  expect.hasAssertions();
  const asked: string[] = [];
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async ({ url }) => {
      asked.push(new URL(url).pathname);
      await Bun.sleep(asked.length > 1 ? 300 : 0);
      return new Response(
        `<head><link rel="icon" href="data:,"><meta name="page-person" content="anna"><script>${NEVER_KEPT}</script></head><body>`,
        { headers: PRIVATE },
      );
    },
  });
  const browser = await chromium.launch();
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  const page = await browser.newPage();
  await page.goto(`${web.url.origin}/patients/7`);
  await page.evaluate(`
    dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    setTimeout(() => new BroadcastChannel("page-person").postMessage("logged out " + Date.now()), 50);`);
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 5000 })
    .toBe("/");
  await page.waitForTimeout(500);
  expect(asked).toStrictEqual(["/patients/7", "/patients/7", "/"]);
});

test("a page that could not leave at a first log-out leaves at the next one", async () => {
  expect.hasAssertions();
  const asked: string[] = [];
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async ({ url }) => {
      asked.push(new URL(url).pathname);
      return new Response(
        `<head><link rel="icon" href="data:,"><meta name="page-person" content="anna"><script>${NEVER_KEPT}</script></head><body>`,
        { headers: PRIVATE },
      );
    },
  });
  const browser = await chromium.launch();
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  const page = await browser.newPage();
  await page.goto(`${web.url.origin}/patients/7`);
  await page.evaluate(`
    const replace = history.replaceState;
    history.replaceState = () => { history.replaceState = replace; throw new Error("too many"); };
    const tabs = new BroadcastChannel("page-person");
    tabs.postMessage("logged out " + Date.now());
    setTimeout(() => tabs.postMessage("logged out " + Date.now()), 100);`);
  await expect
    .poll(() => new URL(page.url()).pathname, { timeout: 5000 })
    .toBe("/");
  await page.waitForTimeout(500);
  expect(asked).toStrictEqual(["/patients/7", "/"]);
});
