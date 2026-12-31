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
    import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
    import { useTryAgain } from "#/lib/try-again.ts";
    import { routeTree } from "#/route-tree.gen.ts";
    const Failed = ({ reset, error: { status, code, answer, digest } }) => { const tryAgain = useTryAgain(reset); const isReady = useHydrated(); return <><p role="status">{["failed", status, code, answer, digest].filter(Boolean).join(" ")}</p><button disabled={!isReady} onClick={tryAgain}>Try again</button></>; };
    export function getRouter() {
      const queryClient = queryClientWith({ queryCache: new QueryCache({ onError: (error, { queryKey: [kind] }) => { if (kind.startsWith("marked") && typeof document === "undefined") error.digest = "3f2a-91c"; } }) });
      leaveWhenSignedOut(queryClient, { signInAddress: () => "/signin" });
      const router = createRouter({ routeTree, context: { queryClient }, defaultErrorComponent: Failed });
      setupRouterSsrQueryIntegration({ router, queryClient });
      return router;
    }`,
  "src/routes/__root.tsx": `
    import { createRootRouteWithContext, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
    export const Route = createRootRouteWithContext()({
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
        headers: { "access-control-allow-origin": "*" },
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
    stdio: "ignore",
  });
  onTestFinished(() => void app.kill());
  const status = async () => {
    const answer = await fetch(address).catch(() => undefined);
    return answer?.status;
  };
  await expect.poll(status, { timeout: 10_000 }).toBeDefined();
  return { address, cwd };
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
  const app = await startApp(appFiles(address));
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
