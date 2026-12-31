import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { tree } from "./tree.ts";

const JIGO = path.join(import.meta.dirname, "..");
const SHARED = path.join(JIGO, "src/shared");
const BUILD = "node_modules/vite/bin/vite.js";
const LIVE = { ...process.env, NODE_ENV: "production" };

const appFiles = (api: string) => ({
  "package.json": '{ "type": "module", "imports": { "#/*": "./src/*" } }',
  "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }',
  "vite.config.ts": `
    import { webConfig } from "./src/lib/web-config.ts";
    export default webConfig();`,
  "src/start.ts": `
    import { createStart } from "@tanstack/react-start";
    import { hideErrorDetails, refuseOtherSites } from "#/lib/start-guards.ts";
    export const startInstance = createStart(() => ({ requestMiddleware: [refuseOtherSites()], serializationAdapters: [hideErrorDetails] }));`,
  "src/router.tsx": `
    import { QueryCache } from "@tanstack/react-query";
    import { createRouter, useHydrated } from "@tanstack/react-router";
    import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
    import { queryClientWith } from "#/lib/query-client.ts";
    import { keepPlace } from "#/lib/keep-place.ts";
    import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
    import { useTryAgain } from "#/lib/try-again.ts";
    import { routeTree } from "#/route-tree.gen.ts";
    const Failed = ({ reset, error: { status, code, answer, digest } }) => { const tryAgain = useTryAgain(reset); const isReady = useHydrated(); return <><p role="status">{["failed", status, code, answer, digest].filter(Boolean).join(" ")}</p><button disabled={!isReady} onClick={tryAgain}>Try again</button></>; };
    export function getRouter() {
      const queryClient = queryClientWith({ queryCache: new QueryCache({ onError: (error, { queryKey: [kind] }) => { if (kind.startsWith("marked") && typeof document === "undefined") error.digest = "3f2a-91c"; } }) });
      leaveWhenSignedOut(queryClient, { signInAddress: () => "/signin" });
      const router = createRouter({ routeTree, context: { queryClient }, defaultErrorComponent: Failed, scrollRestoration: true });
      keepPlace(router);
      router.subscribe("onRendered", () => { Object.assign(globalThis, { isRendered: true, router }); });
      setupRouterSsrQueryIntegration({ router, queryClient });
      return router;
    }`,
  "src/routes/__root.tsx": `
    import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
    export const Route = createRootRouteWithContext()({
      headers: () => ({ "cache-control": "private, no-store" }),
      component: () => <html lang="en"><head><HeadContent /></head><body><Outlet /><Scripts /></body></html>,
    });`,
  "src/routes/$.tsx": `
    import { createFileRoute, notFound } from "@tanstack/react-router";
    export const Route = createFileRoute("/$")({
      beforeLoad: () => notFound({ throw: true }),
      head: () => ({ meta: [{ title: "Not found | Notes" }] }),
      notFoundComponent: () => <p role="status">no such page</p>,
    });`,
  "src/routes/$kind.tsx": `
    import { useQuery, useSuspenseInfiniteQuery } from "@tanstack/react-query";
    import { createFileRoute } from "@tanstack/react-router";
    import { startReads, useRead } from "#/lib/reads.ts";
    import { refusalFrom } from "#/lib/request-error.ts";
    const asker = typeof document === "undefined" ? "server" : "browser";
    const notes = (kind) => ({
      queryKey: [kind],
      queryFn: async () => {
        const answer = await fetch("${api}" + kind + "/" + asker);
        const said = await answer.text();
        if (answer.ok) return said;
        if (answer.status === 500) throw new TypeError(said);
        throw refusalFrom(answer.status, { data: { error: { code: "down", message: said } } }, { isRead: true, answer: "none" });
      },
    });
    const pages = (kind) => ({ ...notes(kind), initialPageParam: 1, getNextPageParam: () => null, queryFn: async ({ pageParam }) => (await notes(kind).queryFn()) + " on page " + pageParam });
    const needing = (kind) => ({ queryKey: [kind, "needs"], queryFn: async ({ client }) => "found " + await client.query(notes(kind)) });
    const Shown = {
      pages: ({ kind }) => useSuspenseInfiniteQuery(pages(kind)).data.pages.join(),
      needing: ({ kind }) => useRead(needing(kind)),
      chain: ({ kind }) => { const { data, error } = useQuery(needing(kind)); return data ?? (error ? "failed" : <i>waiting</i>); },
      plain: ({ kind }) => { const { data, error } = useQuery(notes(kind)); return data ?? (error ? "failed" : <i>waiting</i>); },
    };
    const readsOf = (kind) => kind.startsWith("pages") ? pages(kind) : kind.startsWith("needing") ? needing(kind) : notes(kind);
    export const Route = createFileRoute("/$kind")({
      loader: ({ context, params }) => { if (params.kind !== "partOnly") startReads(context.queryClient, readsOf(params.kind)); if (params.kind === "loader" && typeof document === "undefined") throw new Error("the loader failed"); return params.kind === "slowPage" ? new Promise((resolve) => setTimeout(resolve, typeof document === "undefined" ? 2500 : 0, null)) : null; },
      component: () => {
        const { kind } = Route.useParams();
        const Part = Shown[/^[a-z]+/.exec(kind)[0]] ?? (() => useRead(notes(kind)));
        return <p role="status"><Part kind={kind} /></p>;
      },
    });`,
});

function apiThatFails(failures: Record<string, Record<string, number>>) {
  const asked: string[] = [];
  const api = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: ({ url }) => {
      const [, kind = "", asker = ""] = new URL(url).pathname.split("/");
      asked.push(`${kind} ${asker}`);
      const { status = 200, [asker]: most = 0 } = failures[kind] ?? {};
      const times = asked.filter((each) => each === `${kind} ${asker}`).length;
      return new Response(times > most ? "every note" : "secret", {
        status: times > most ? 200 : status,
        headers: {
          "access-control-allow-origin": "*",
          ...(asker === "html" && { "content-type": "text/html" }),
        },
      });
    },
  });
  onTestFinished(async () => api.stop(true));
  return { address: String(api.url), asked };
}

function freePort() {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return port;
}

async function startBuilt(files: Record<string, string>) {
  const shared = readdirSync(SHARED).map((name) => [
    `src/lib/${name}`,
    readFileSync(path.join(SHARED, name), "utf8"),
  ]);
  const cwd = tree({ ...files, ...Object.fromEntries(shared) });
  symlinkSync(path.join(JIGO, "node_modules"), path.join(cwd, "node_modules"));
  const built = spawnSync(process.execPath, ["--bun", BUILD, "build"], {
    cwd,
    env: LIVE,
    encoding: "utf8",
  });
  expect(built.status, built.stdout + built.stderr).toBe(0);
  const address = `http://127.0.0.1:${freePort()}`;
  const app = spawn(process.execPath, [".output/server/index.mjs"], {
    cwd,
    env: { ...LIVE, HOST: "127.0.0.1", PORT: new URL(address).port },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const printed: string[] = [];
  for (const output of [app.stdout, app.stderr]) {
    output.on("data", (part) => printed.push(String(part)));
  }
  onTestFinished(() => void app.kill());
  const status = async () => {
    const answer = await fetch(address).catch(() => undefined);
    return answer?.status;
  };
  await expect.poll(status, { timeout: 10_000 }).toBeDefined();
  return { address, cwd, printed };
}

async function startApp(files: Record<string, string>) {
  const { address } = await startBuilt(files);
  return address;
}

test("a read that fails while the server renders is started anew by the browser, and an error shows its ID but never its message", async () => {
  expect.hasAssertions();
  const { address, asked } = apiThatFails({
    once: { status: 503, server: 1 },
    onServer: { status: 503, server: 9 },
    always: { status: 503, server: 9, browser: 9 },
    refused: { status: 409, server: 9 },
    broken: { status: 500, server: 9 },
    markedBroken: { status: 500, server: 9 },
    pages: { status: 503, server: 9 },
    pagesAlways: { status: 503, server: 9, browser: 9 },
    needing: { status: 503, server: 9 },
    chain: { status: 503, server: 9 },
    plain: { status: 503, server: 9 },
    late: { status: 503, server: 9 },
    slowPage: { status: 503, server: 9 },
    signedOut: { status: 401, server: 9 },
    partOnly: { status: 409, server: 9 },
  });
  const { address: app, printed } = await startBuilt(appFiles(address));
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const visit = async (kind: string) => {
    const page = await browser.newPage();
    const tells = page
      .waitForResponse(`${app}/${kind}`)
      .then(async (answer) => answer.text())
      .then((text) => text.includes("secret"));
    if (kind === "late") {
      await page.route(/_kind/u, async (route) => {
        await Bun.sleep(2500);
        await route.continue();
      });
    }
    await page.goto(`${app}/${kind}`);
    const shown = await page
      .getByRole("status")
      .filter({ hasNotText: "waiting" })
      .textContent();
    const askers = asked
      .filter((each) => each.startsWith(`${kind} `))
      .map((each) => each.replace(`${kind} `, ""));
    return { shown, askers, tells: await tells };
  };
  const twice = ["server", "server"];
  const anew = [...twice, "browser"];
  const wanted = {
    once: ["every note", twice],
    onServer: ["every note", anew],
    late: ["every note", anew],
    slowPage: ["every note", anew],
    plain: ["every note", anew],
    pages: ["every note on page 1", anew],
    needing: ["found every note", [...twice, ...anew]],
    chain: ["found every note", anew],
    always: ["failed 503 down none", [...anew, "browser"]],
    pagesAlways: ["failed 503 down none", [...anew, "browser"]],
    refused: ["failed 409 down none", ["server"]],
    broken: ["failed", ["server"]],
    markedBroken: ["failed 3f2a-91c", ["server"]],
  } as const;
  const visits = await Promise.all(
    Object.keys(wanted).map(async (kind) => [kind, await visit(kind)]),
  );
  expect(Object.fromEntries(visits)).toStrictEqual(
    Object.fromEntries(
      Object.entries(wanted).map(([kind, [shown, askers]]) => [
        kind,
        {
          shown,
          askers,
          tells: false,
        },
      ]),
    ),
  );
  const page = await browser.newPage();
  await page.goto(`${app}/signedOut`);
  await page.waitForURL(`${app}/signin`);
  expect(asked.filter((each) => each.startsWith("signedOut "))).toStrictEqual([
    "signedOut server",
  ]);
  await Promise.all(
    ["refused", "partOnly", "loader"].map(async (kind) => {
      const failed = await browser.newPage();
      await failed.goto(`${app}/${kind}`);
      await failed.getByText("failed").waitFor();
      await failed.getByRole("button", { name: "Try again" }).click();
      await failed.getByText("every note").waitFor();
    }),
  );
  const signedOut = /RequestError: The API refused the request \(401.*/u;
  expect(printed.join("")).toMatch(signedOut);
  expect(printed.join("")).not.toMatch(/RequestError.*secret|reason/u);
  const lost = await browser.newPage();
  const answer = await lost.goto(`${app}/no/such`);
  expect(answer?.status()).toBe(404);
  await expect(answer?.text()).resolves.toMatch(
    /<title>Not found \| Notes<\/title>.*no such page/su,
  );
  await lost.goto(`${app}/once`);
  await expect(lost.title()).resolves.toBe("");
  await lost.evaluate('history.pushState({}, "", "/no/such")');
  await lost.getByText("no such page").waitFor();
  await lost.waitForFunction('document.title === "Not found | Notes"');
});

test.each([
  ["", { own: null, isKept: true, isOwnKept: true }],
  [
    '{ routeRules: { "/**": { headers: { "x-all": "1" } }, "/assets/**": { headers: { "x-own": "1" } }, "/assets/own.txt": { headers: { "Cache-Control": "no-cache, no-store" } } } }',
    { own: "1", isKept: true, isOwnKept: false },
  ],
  [
    '{ routeRules: { "/assets/**": { headers: { "Cache-Control": "no-store" } } } }',
    { own: null, isKept: false, isOwnKept: false },
  ],
])(
  "only a file that exists may be kept for a year, and the built app does not start with a wrong PORT, with webConfig(%s)",
  async (options, { own, isKept, isOwnKept }) => {
    expect.hasAssertions();
    const { "src/start.ts": guarded, ...others } = appFiles("");
    const { address: app, cwd } = await startBuilt({
      ...others,
      "public/assets/own.txt": "own",
      "vite.config.ts": others["vite.config.ts"].replace(
        "webConfig()",
        `webConfig(${options})`,
      ),
      "src/start.ts": guarded
        .replace(
          "requestMiddleware: [",
          `requestMiddleware: [createMiddleware().server(({ next, pathname, request }) => request.method === "GET" && pathname === "/assets" && !request.headers.has("x-in") ? Response.redirect(new URL("/signin", request.url)) : next()), `,
        )
        .replace(
          "import { createStart }",
          "import { createMiddleware, createStart }",
        ),
    });
    const files = path.join(cwd, ".output/public/assets");
    const file = readdirSync(files).find((name) => name.endsWith(".js"));
    const ask = async (address: string, request: RequestInit = {}) => {
      const { status, headers } = await fetch(`${app}${address}`, {
        redirect: "manual",
        ...request,
      });
      const lasts = headers.get("cache-control")?.includes("max-age") ?? false;
      const added = [headers.get("x-all"), headers.get("x-own")];
      return { status, lasts, added, tag: headers.get("etag") ?? "" };
    };
    const foreign = {
      method: "POST",
      headers: { origin: "https://evil.test" },
    };
    const { tag, added } = await ask(`/assets/${file}`);
    expect(added).toStrictEqual([own, own]);
    const asked: [string, RequestInit, number, boolean][] = [
      [`/assets/${file}`, {}, 200, isKept],
      [`/assets/${file}`, { method: "HEAD" }, 200, isKept],
      [
        `/assets/${file}`,
        { headers: { "accept-encoding": "br" } },
        200,
        isKept,
      ],
      [`/assets/${file}`, { headers: { "if-none-match": tag } }, 304, isKept],
      ["/assets/own.txt", {}, 200, isOwnKept],
      ["/assets", {}, 302, false],
      ["/assets/", {}, 307, false],
      ["/assets", { headers: { "x-in": "yes" } }, 200, false],
      ["/assets", foreign, 403, false],
      ["/assets/gone.js", {}, 404, false],
      ["/assets/gone.js", foreign, 403, false],
      ["/assets%2Fgone.js", {}, 200, false],
      ["/assets%5Cgone.js", {}, 200, false],
      ["/assets%2Fgone.js", foreign, 403, false],
    ];
    const answers = await Promise.all(
      asked.map(async ([address, request]) => {
        const { status, lasts } = await ask(address, request);
        return [address, request, status, lasts];
      }),
    );
    expect(answers).toStrictEqual(asked);
    const wrong = spawnSync(process.execPath, [".output/server/index.mjs"], {
      cwd,
      env: { ...LIVE, HOST: "127.0.0.1", PORT: "abc" },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(wrong.status).toBe(1);
    expect(wrong.stderr).toContain(
      "PORT must be a whole number from 1 to 65535",
    );
  },
);

test("nobody may keep a page or data without a rule of its own, whatever the app says and however it fails", async () => {
  expect.hasAssertions();
  const { address: api } = apiThatFails({ broken: { status: 500, server: 9 } });
  const files = appFiles(api);
  const app = await startApp({
    ...files,
    "vite.config.ts": `
      import { webConfig } from "./src/lib/web-config.ts";
      export default webConfig({ routeRules: { "/once": { headers: { "cache-control": "public, max-age=600" } }, "/proxied": { proxy: "${api}page/html", headers: { "cache-control": "public, max-age=600" } } } });`,
    "public/assets/file.html": "<p>file</p>",
    "src/routes/__root.tsx":
      `import { rootHead } from "#/lib/root-head.ts";${files["src/routes/__root.tsx"]}`.replace(
        "component:",
        'head: ({ matches }) => { if (matches.at(-1).pathname === "/headless") throw new Error("secret"); return rootHead({ title: "Notes", styles: "/a.css", icons: [] }); }, component:',
      ),
    "src/routes/headless.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/headless")({ component: () => <p>shown</p> });`,
    "src/routes/lost.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/lost")({ loader: () => { throw new Error("secret"); }, component: () => null });`,
    "src/routes/form.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/form")({ server: { handlers: { GET: () => new Response("<p>form</p>", { headers: { "content-type": "Text/HTML; Charset=UTF-8", "cache-control": "public, no-transform" } }) } } });`,
    "public/robots.txt": "User-agent: *",
    "src/routes/data.$kind.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/data/$kind")({ server: { handlers: { GET: ({ params: { kind } }) => Response.json("Anna", { status: kind === "refused" ? 403 : 200, headers: kind === "own" ? { "cache-control": "public, max-age=60" } : {} }) } } });`,
  });
  const visits = [
    "once",
    "broken",
    "headless",
    "lost",
    "form",
    "proxied",
    "assets/file.html",
    "no/such",
    "data/plain",
    "data/refused",
    "data/own",
    "robots.txt",
  ].map(async (kind) => {
    const answer = await fetch(`${app}/${kind}`);
    const text = await answer.text();
    const isApp = text.includes("jigoPage");
    return [kind, answer.status, answer.headers.get("cache-control"), isApp];
  });
  await expect(Promise.all(visits)).resolves.toStrictEqual([
    ["once", 200, "private, no-store", true],
    ["broken", 200, "private, no-store", true],
    ["headless", 200, "private, no-store", false],
    ["lost", 500, "private, no-store", true],
    ["form", 200, "private, no-store, no-transform", false],
    ["proxied", 200, "private, no-store", false],
    ["assets/file.html", 200, "private, no-store", false],
    ["no/such", 404, "private, no-store", true],
    ["data/plain", 200, "private, no-store", false],
    ["data/refused", 403, "private, no-store", false],
    ["data/own", 200, "public, max-age=60", false],
    ["robots.txt", 200, null, false],
  ]);
});

const says = (address: string, name: string) => `
  import { createFileRoute } from "@tanstack/react-router";
  export const Route = createFileRoute("${address}")({ server: { handlers: { POST: () => new Response("${name}") } } });`;

const { "src/start.ts": start, ...plainFiles } = appFiles("");

test("a change from another website reaches only an address that has a door of its own, however the address is written", async () => {
  expect.hasAssertions();
  const app = await startApp({
    ...plainFiles,
    "src/start.ts": start.replace(
      "refuseOtherSites()",
      'refuseOtherSites({ haveOwnDoor: ["/mcp", "/oauth/*", "/@me"] })',
    ),
    "src/routes/index.tsx": says("/", "home"),
    "src/routes/signin.tsx": says("/signin", "sign-in"),
    "src/routes/mcp.tsx": says("/mcp", "mcp door"),
    "src/routes/mcp.info.tsx": says("/mcp/info", "page beside the door"),
    "src/routes/oauth.$.tsx": says("/oauth/$", "oauth door"),
    "src/routes/@me.tsx": says("/@me", "me door"),
    "src/routes/api.$.tsx": says("/api/$", "api door"),
    "src/routes/$kind.tsx": says("/$kind", "any page"),
  });
  const ask = async (address: string, origin: string) => {
    const answer = await fetch(`${app}${address}`, {
      method: "POST",
      headers: { origin },
      redirect: "manual",
    });
    return answer.ok ? answer.text() : answer.status;
  };
  const asked = async (addresses: readonly string[], origin: string) =>
    Object.fromEntries(
      await Promise.all(
        addresses.map(async (each) => [each, await ask(each, origin)]),
      ),
    );
  const doors = {
    "/api/notes": "api door",
    "/api/notes/": "api door",
    "/api/a%20b": "api door",
    "/%61pi/notes": "api door",
    "/api/..%2fsignin": "api door",
    "/api/%2561": "api door",
    "/mcp": "mcp door",
    "/mcp/": "mcp door",
    "/mcp//": "mcp door",
    "/mcp%20": "mcp door",
    "/oauth/token": "oauth door",
    "/api/..%09": "api door",
    "/api/.%0d.": "api door",
    "/api/%2e%2e%20?a=1": "api door",
    "/oauth/..%0a": "oauth door",
    "/@me": "me door",
  };
  const pages = {
    "/": "home",
    "/signin": "sign-in",
    "/SIGNIN": "sign-in",
    "/mcp/info": "page beside the door",
    "/api/..%20": "home",
    "/mcp/..%20": "home",
    "/%40me": "any page",
    "/%40me//": "any page",
    "/notes": "any page",
  };
  await expect(asked(Object.keys(pages), app)).resolves.toStrictEqual(pages);
  await expect(
    asked(Object.keys(pages), "https://evil.test"),
  ).resolves.toStrictEqual(
    Object.fromEntries(Object.keys(pages).map((each) => [each, 403])),
  );
  await expect(
    asked(Object.keys(doors), "https://evil.test"),
  ).resolves.toStrictEqual(doors);
});

const LONG_PAGES = `
  import { useSuspenseInfiniteQuery } from "@tanstack/react-query";
  import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
  import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
  import { startReads, useRead } from "#/lib/reads.ts";
  import { RequestError } from "#/lib/request-error.ts";
  const after = (ms) => new Promise((resolve) => setTimeout(resolve, Number(ms)));
  const numbers = (start, count) => Array.from({ length: count }, (_, index) => start + index);
  const list = (kind, ms) => ({ queryKey: [kind, ms], queryFn: async () => {
    await after(ms);
    if (/browser|chat/iu.test(kind) && typeof document === "undefined") throw new RequestError({ status: 503, mayRepeat: true });
    return numbers(0, 60);
  } });
  const parts = (ms) => ({ queryKey: ["endless", ms], initialPageParam: 0, getNextPageParam: (_, all) => all.length < 6 ? all.length : null, queryFn: async ({ pageParam }) => { await after(ms); return numbers(pageParam * 20, 20); } });
  const Rows = ({ all }) => <ul style={{ margin: 0 }}>{all.map((each) => <li key={each} id={"row" + each} style={{ height: 60 }}>{each}</li>)}</ul>;
  const List = ({ kind, ms }) => <Rows all={useRead(list(kind, ms))} />;
  function Chat({ kind, ms }) {
    const all = useRead(list(kind, ms));
    const last = useRef(null);
    useLayoutEffect(() => { const box = last.current.closest("#box") ?? document.documentElement; box.scrollTop = box.scrollHeight; }, []);
    return <><Rows all={all} /><p ref={last}>last</p></>;
  }
  const Box = ({ children }) => <div id="box" style={{ height: 400, overflow: "auto" }}>{children}</div>;
  const Shown = {
    endless: ({ ms }) => <Endless ms={ms} />,
    chat: Chat,
    boxChat: Chat,
    boxImages: () => <Box><p id="row0">images</p>{numbers(0, 20).map((each) => <img key={each} src={"/late.svg?" + each} alt="" style={{ display: "block" }} />)}</Box>,
    boxSkeleton: (props) => <Box><List {...props} /></Box>,
    boxRow: ({ kind, ms }) => { useRead(list(kind, ms)); return <p id="row0" style={{ width: 5000 }}>cards</p>; },
    boxLateChat: (props) => { useRead(list(props.kind, props.ms)); return <Box><Chat {...props} /></Box>; },
  };
  function Endless({ ms }) {
    const { data, fetchNextPage, hasNextPage } = useSuspenseInfiniteQuery(parts(ms));
    const end = useRef(null);
    useEffect(() => {
      const watch = new IntersectionObserver(([{ isIntersecting }]) => { if (isIntersecting && hasNextPage) void fetchNextPage({ cancelRefetch: false }); });
      watch.observe(end.current);
      return () => watch.disconnect();
    });
    return <><Rows all={data.pages.flat()} /><p ref={end}>end</p></>;
  }
  export const Route = createFileRoute("/long/$kind/$ms")({
    loader: ({ context, params: { kind, ms } }) => kind === "slow" ? after(ms) : startReads(context.queryClient, kind === "endless" ? parts(ms) : list(kind, ms)),
    component: () => {
      const { kind, ms } = Route.useParams();
      const router = useRouter();
      const Part = Shown[kind] ?? List;
      const waiting = kind === "boxSkeleton" ? <Box><Rows all={numbers(200, 10)} /></Box> : <p>waiting</p>;
      const rows = <Suspense fallback={waiting}><Part kind={kind} ms={ms} /></Suspense>;
      const isBox = ["box", "boxChat", "boxRow"].includes(kind);
      return <main><Link to="/signin">away</Link><button onClick={() => void router.invalidate()}>load again</button>{isBox ? <Box>{rows}</Box> : rows}{kind === "two" && <Rows all={numbers(100, 20)} />}</main>;
    },
  });`;

const PERSON = {
  userAgent:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36",
  viewport: { width: 390, height: 844 },
};

async function startLongPages() {
  const app = await startApp({
    ...appFiles(""),
    "src/routes/signin.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/signin")({ component: () => <p>signed out</p> });`,
    "src/routes/long.$kind.$ms.tsx": LONG_PAGES,
    "src/routes/next.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/next")({
        loader: () => new Promise((resolve) => setTimeout(resolve, 2500)),
        pendingMs: 0,
        pendingComponent: () => <p style={{ height: 5000 }}>on its way</p>,
        component: () => <p>arrived</p>,
      });`,
  });
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const open = async (address: string) => {
    const page = await browser.newPage(PERSON);
    await page.route(/late\.svg/u, async (route) => {
      await Bun.sleep(700);
      await route.fulfill({
        contentType: "image/svg+xml",
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="200" />',
      });
    });
    await page.goto(`${app}/long/${address}`);
    await page.locator("#row0").waitFor();
    await page.waitForFunction("globalThis.isRendered");
    const box = address.startsWith("box") ? "#box" : ":root";
    const top = async () =>
      page
        .locator(box)
        .first()
        .evaluate((each) => Math.round(each.scrollTop));
    const goTo = async (place: number) => {
      await page.locator(box).evaluate((each, to) => {
        each.scrollTop = to;
      }, place);
      await expect.poll(top).toBe(place);
      await page.waitForTimeout(100);
    };
    return { page, top, goTo };
  };
  return { app, browser, open };
}

test("a long page comes back to the same place, also when its list arrives late, and never moves a person who scrolls", async () => {
  expect.hasAssertions();
  const { app, browser, open } = await startLongPages();
  const reloaded = [
    "list/0",
    "list/300",
    "browser/300",
    "box/300",
    "two/300",
    "boxSkeleton/300",
    "boxImages/0",
  ].map(async (address) => {
    const { page, top, goTo } = await open(address);
    await goTo(1500);
    await page.reload();
    await expect.poll(top, { timeout: 5000 }).toBe(1500);
    await page.reload();
    await expect.poll(top, { timeout: 5000 }).toBe(1500);
    await page.getByText("away").evaluate((link) => {
      link.click();
    });
    await page.getByText("signed out").waitFor();
    await page.goBack();
    await expect.poll(top, { timeout: 5000 }).toBe(1500);
  });
  const endless = async () => {
    const { page, top, goTo } = await open("endless/100");
    for (const row of [19, 39, 59]) {
      await page.locator(`#row${row}`).scrollIntoViewIfNeeded();
      await page.locator("p", { hasText: "end" }).scrollIntoViewIfNeeded();
      await page.locator(`#row${row + 20}`).waitFor();
    }
    await goTo(3500);
    await page.reload();
    await expect.poll(top, { timeout: 5000 }).toBe(3500);
  };
  const marked = async () => {
    const { page, top, goTo } = await open("list/300#row30");
    await expect.poll(top, { timeout: 5000 }).toBeGreaterThan(1700);
    await goTo(600);
    await page.reload();
    await expect.poll(top, { timeout: 5000 }).toBe(600);
  };
  const leftEarly = async () => {
    const page = await browser.newPage(PERSON);
    await page.goto(`${app}/long/list/1500#row30`, { waitUntil: "commit" });
    await page.waitForFunction("globalThis.isRendered");
    await page.reload();
    await expect
      .poll(async () => page.evaluate("document.documentElement.scrollTop"), {
        timeout: 5000,
      })
      .toBeGreaterThan(1700);
  };
  const goesAwayEarly = async () => {
    const { page, top, goTo } = await open("list/1500");
    await goTo(1500);
    const reloadTo = async (act: () => Promise<unknown>) => {
      await page.reload({ waitUntil: "commit" });
      await page.getByText("waiting").waitFor();
      await page.waitForFunction("globalThis.isRendered");
      await act();
      await expect.poll(top, { timeout: 5000 }).toBe(1500);
    };
    await reloadTo(async () => {
      await page.keyboard.press("F5");
      await page.reload();
    });
    await reloadTo(async () => {
      await page.getByText("away").click();
      await page.getByText("signed out").waitFor();
      await page.goBack();
    });
    await reloadTo(async () => {
      await page.evaluate(`void router.navigate({ to: "/long/slow/5000" })`);
      await page.waitForFunction("location.pathname.includes('slow')");
      await page.goBack();
    });
    await page.goto(`${app}/signin`);
    await page.goBack();
    await expect.poll(top, { timeout: 5000 }).toBe(1500);
    await page.evaluate(`void router.navigate({ to: "/long/list/1" })`);
    await page.waitForFunction("location.pathname.endsWith('/1')");
    await expect.poll(top, { timeout: 5000 }).toBe(0);
  };
  const scrollsWhileWaiting = async () => {
    const { page, top, goTo } = await open("list/0");
    await goTo(1500);
    await page.evaluate(`void router.navigate({ to: "/next" })`);
    await page.getByText("on its way").waitFor();
    await goTo(300);
    await page.getByText("arrived").waitFor();
    await page.goBack();
    await expect.poll(top, { timeout: 5000 }).toBe(1500);
  };
  const leavesWaitingScreenAlone = async () => {
    const { page, top, goTo } = await open("list/1500");
    await goTo(1500);
    await page.reload({ waitUntil: "commit" });
    await page.getByText("waiting").waitFor();
    await page.waitForFunction("globalThis.isRendered");
    await page.evaluate(`void router.navigate({ to: "/next" })`);
    await page.getByText("on its way").waitFor();
    await page.waitForTimeout(500);
    await expect(top()).resolves.toBe(0);
    await page.goBack();
    await expect.poll(top, { timeout: 5000 }).toBe(1500);
  };
  const leavesRowEarly = async () => {
    const { page } = await open("boxRow/1500");
    const box = page.locator("#box");
    await box.evaluate((each) => {
      each.scrollLeft = 1500;
    });
    await page.waitForTimeout(200);
    await page.reload({ waitUntil: "commit" });
    await page.getByText("waiting").waitFor();
    await page.waitForFunction("globalThis.isRendered");
    await page.getByText("away").click();
    await page.getByText("signed out").waitFor();
    await page.goBack();
    await expect
      .poll(async () => box.evaluate((each) => each.scrollLeft), {
        timeout: 5000,
      })
      .toBe(1500);
  };
  const staysAtTop = async () => {
    const { page, top, goTo } = await open("list/1500");
    await goTo(1500);
    await page.reload({ waitUntil: "commit" });
    await page.getByText("waiting").waitFor();
    await page.waitForFunction("globalThis.isRendered");
    await page.keyboard.press("Control+End");
    for (const again of [true, false]) {
      await page.locator("#row0").waitFor();
      await page.waitForTimeout(300);
      await expect(top()).resolves.toBe(0);
      if (again) {
        await page.reload();
      }
    }
  };
  const comesBackBeforeLeaving = async () => {
    const { page, top, goTo } = await open("list/0");
    await goTo(600);
    await page.evaluate(`void router.navigate({ to: "/long/slow/3000" })`);
    await page.waitForFunction("location.pathname.includes('slow')");
    await goTo(2000);
    await page.goBack();
    await page.waitForTimeout(500);
    await expect(top()).resolves.toBe(2000);
  };
  const movesWithoutInput = async () => {
    const { page, top, goTo } = await open("two/1500");
    const moveTo = async (place: number) => {
      await page.waitForFunction("globalThis.isRendered");
      await page.evaluate(`document.documentElement.scrollTop = ${place}`);
      await page.locator("#row0").waitFor();
      await page.waitForTimeout(300);
      await expect(top()).resolves.toBeGreaterThan(3000);
    };
    await goTo(1500);
    await page.reload({ waitUntil: "commit" });
    await page.getByText("waiting").waitFor();
    await moveTo(100);
    await page.evaluate(
      `void router.navigate({ to: "/long/two/1600", hash: "row30" })`,
    );
    await page.getByText("waiting").waitFor();
    await moveTo(300);
  };
  const chats = ["chat/300", "boxChat/300", "boxLateChat/300"].map(
    async (address) => {
      const { page, top, goTo } = await open(address);
      const end = await top();
      expect(end).toBeGreaterThan(2500);
      await goTo(1500);
      await page.reload();
      await page.locator("#row0").waitFor();
      await page.waitForFunction("globalThis.isRendered");
      await page.waitForTimeout(500);
      await expect(top()).resolves.toBe(end);
    },
  );
  const scrolls = async () => {
    const { page, top, goTo } = await open("list/4000");
    await goTo(1500);
    await page.reload({ waitUntil: "commit" });
    await page.getByText("waiting").waitFor();
    await page.waitForFunction("globalThis.isRendered");
    await page.mouse.wheel(0, 50);
    await page.locator("#row0").waitFor();
    await page.getByText("load again").evaluate((button) => {
      button.click();
    });
    await page.waitForTimeout(500);
    await expect(top()).resolves.toBeLessThan(100);
    await goTo(900);
    await page.reload();
    await expect.poll(top, { timeout: 5000 }).toBe(900);
  };
  await Promise.all([
    ...reloaded,
    ...chats,
    endless(),
    marked(),
    leftEarly(),
    goesAwayEarly(),
    scrollsWhileWaiting(),
    leavesWaitingScreenAlone(),
    leavesRowEarly(),
    staysAtTop(),
    comesBackBeforeLeaving(),
    movesWithoutInput(),
    scrolls(),
  ]);
}, 90_000);

const LOST_NOTE = `
  import { createFileRoute, notFound, redirect } from "@tanstack/react-router";
  import { startReads, useRead } from "#/lib/reads.ts";
  const leave = {
    plain: () => notFound({ throw: true }),
    inShop: () => notFound({ routeId: "/shop", throw: true }),
    withData: () => notFound({ data: { owner: "secret" }, throw: true }),
    withHeaders: () => notFound({ headers: { "x-owner": "secret" }, throw: true }),
    elsewhere: () => redirect({ to: "/signin", state: { owner: "secret" }, throw: true }),
  };
  const note = (kind) => ({ queryKey: ["lost", kind], queryFn: async () => {
    if (typeof document !== "undefined") return "read in the browser";
    await new Promise((resolve) => setTimeout(resolve, 300));
    leave[kind]();
  } });
  export const Route = createFileRoute("/shop/$kind")({
    loader: ({ context, params }) => startReads(context.queryClient, note(params.kind)),
    component: () => <p role="status">{useRead(note(Route.useParams().kind))}</p>,
    notFoundComponent: ({ data }) => <p role="status">no such note{data?.owner}</p>,
  });`;

test("a read that finds nothing after the page is on its way shows the page for that, and its data and headers stay on the web server", async () => {
  expect.hasAssertions();
  const app = await startApp({
    ...appFiles(""),
    "src/routes/shop.tsx": `
      import { createFileRoute, Outlet } from "@tanstack/react-router";
      export const Route = createFileRoute("/shop")({ component: Outlet, notFoundComponent: () => <p role="status">not in the shop</p> });`,
    "src/routes/signin.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/signin")({ component: () => <p>signed out</p> });`,
    "src/routes/shop.$kind.tsx": LOST_NOTE,
  });
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const wanted = {
    plain: "no such note",
    inShop: "not in the shop",
    withData: "failed",
    withHeaders: "failed",
    elsewhere: "failed",
  };
  const visits = await Promise.all(
    Object.keys(wanted).map(async (kind) => {
      const page = await browser.newPage(PERSON);
      const sent = page
        .waitForResponse(`${app}/shop/${kind}`)
        .then(async (answer) => answer.text());
      await page.goto(`${app}/shop/${kind}`);
      const shown = await page.getByRole("status").textContent();
      await expect(sent).resolves.not.toContain("secret");
      return [kind, shown];
    }),
  );
  expect(Object.fromEntries(visits)).toStrictEqual(wanted);
});

test("a long page that comes back from the browser's memory goes to the same place, also next to keepPlace", async () => {
  expect.hasAssertions();
  const { open } = await startLongPages();
  const fromMemory = ["list/300", "browser/300", "two/600"].map(
    async (address) => {
      const { page, top, goTo } = await open(address);
      await goTo(1500);
      const comeBack = async () => {
        await page.evaluate(
          'globalThis.isOld = true; void dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))',
        );
        await page.waitForFunction(
          "!globalThis.isOld && globalThis.isRendered",
        );
        await expect.poll(top, { timeout: 5000 }).toBe(1500);
        await page.waitForTimeout(400);
        await expect(top()).resolves.toBe(1500);
      };
      await comeBack();
      await page.reload();
      await expect.poll(top, { timeout: 5000 }).toBe(1500);
      await comeBack();
      await comeBack();
      await page.reload();
      await expect.poll(top, { timeout: 5000 }).toBe(1500);
    },
  );
  await Promise.all(fromMemory);
}, 90_000);
