import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { reservePorts } from "../testing/ports.ts";
import { linkModules } from "./linked-modules.ts";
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
    import { createRouter } from "@tanstack/react-router";
    import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
    import { queryClientWith } from "#/lib/query-client.ts";
    import { keepPlace } from "#/lib/keep-place.ts";
    import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
    import { routeTree } from "#/route-tree.gen.ts";
    const Failed = ({ error: { status, code, answer, digest } }) => { return <p role="status">{["failed", status, code, answer, digest].filter(Boolean).join(" ")}</p>; };
    export function getRouter() {
      const queryClient = queryClientWith({ queryCache: new QueryCache({ onError: (error, { queryKey: [kind] }) => { if (kind.startsWith("marked") && typeof document === "undefined") error.digest = "3f2a-91c"; } }) });
      leaveWhenSignedOut(queryClient, { signInAddress: () => "/signin", person: null });
      const router = createRouter({ routeTree, context: { queryClient }, defaultErrorComponent: Failed, scrollRestoration: true, defaultRemountDeps: ({ params }) => params, scrollToTopSelectors: ["aside"] });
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
      loader: ({ context, params }) => { startReads(context.queryClient, readsOf(params.kind)); return params.kind === "slowPage" ? new Promise((resolve) => setTimeout(resolve, typeof document === "undefined" ? 2500 : 0, null)) : null; },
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
          ...(asker === "html" && {
            "content-type": "text/html",
            "x-content-type-options": "nosniff",
          }),
        },
      });
    },
  });
  onTestFinished(async () => api.stop(true));
  return { address: String(api.url), asked };
}

async function startBuilt(files: Record<string, string>, settings = {}) {
  const shared = readdirSync(SHARED).map((name) => [
    `src/lib/${name}`,
    readFileSync(path.join(SHARED, name), "utf8"),
  ]);
  const cwd = tree({ ...files, ...Object.fromEntries(shared) });
  linkModules(cwd);
  const built = spawnSync(process.execPath, ["--bun", BUILD, "build"], {
    cwd,
    env: LIVE,
    encoding: "utf8",
  });
  expect(built.status, built.stdout + built.stderr).toBe(0);
  const { web } = await reservePorts({ web: 20_500 });
  const address = `http://127.0.0.1:${web}`;
  const app = spawn(process.execPath, [".output/server/index.mjs"], {
    cwd,
    env: {
      ...LIVE,
      HOST: "127.0.0.1",
      PORT: new URL(address).port,
      ...settings,
    },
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

test.each(["web", "liff"])(
  "only an app that the launcher starts sees no .env file, with %sConfig",
  (kind) => {
    expect.hasAssertions();
    const shared = readdirSync(SHARED).map((name) => [
      `src/lib/${name}`,
      readFileSync(path.join(SHARED, name), "utf8"),
    ]);
    const cwd = tree({
      ...appFiles(""),
      ...Object.fromEntries(shared),
      "vite.config.ts": `
        import { ${kind}Config } from "./src/lib/${kind}-config.ts";
        const look = { name: "look", enforce: "post", configResolved: () => { process.env.SEEN = process.env.SECRET; } };
        export default ${kind}Config({ plugins: [look] });
        process.env.OWN = "own";`,
      ".env": "VITE_NAME=from-file\nSECRET=from-file\nGIVEN=from-file\n",
      "ask.ts": `
        import { resolveConfig } from "vite";
        const { env } = await resolveConfig({}, "serve");
        const { SECRET, SEEN, GIVEN, OWN } = process.env;
        console.log("RESULT " + [env.VITE_NAME, SECRET, SEEN, GIVEN, OWN].join());`,
    });
    linkModules(cwd);
    const seen = (settings: Record<string, string>) => {
      const { PATH = "", HOME = "" } = process.env;
      const { stdout, stderr } = spawnSync(
        process.execPath,
        ["--no-env-file", "ask.ts"],
        {
          cwd,
          env: { PATH, HOME, GIVEN: "given", ...settings },
          encoding: "utf8",
        },
      );
      return /^RESULT (?<seen>.*)$/mu.exec(stdout)?.groups?.seen ?? stderr;
    };
    expect(seen({ JIGO_RUN: "1" })).toBe(",,undefined,given,own");
    expect(seen({})).toBe(
      kind === "web"
        ? "from-file,from-file,from-file,given,own"
        : "from-file,,undefined,given,own",
    );
  },
);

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

const CHECKED = "readEnv(z.object({ API_URL: z.url() }))";

test.each([
  ["in getEnv", `getEnv = createServerOnlyFn(() => ${CHECKED})`],
  ["when it is read", `env = ${CHECKED}`],
])(
  "the built app names a missing setting and does not start, when lib/env.ts checks the settings %s",
  async (_, settings) => {
    expect.hasAssertions();
    const files = {
      ...appFiles(""),
      "src/lib/env.ts": `
        import { createServerOnlyFn } from "@tanstack/react-start";
        import { z } from "zod";
        import { readEnv } from "#/lib/server-env.ts";
        export const server = createServerOnlyFn(() => "only here");
        export const ${settings};`,
    };
    const { address, cwd } = await startBuilt(files, {
      API_URL: "http://127.0.0.1:1",
    });
    const { status: found } = await fetch(`${address}/plain`);
    expect(found).toBe(200);
    const without = spawnSync(process.execPath, [".output/server/index.mjs"], {
      cwd,
      env: { ...LIVE, HOST: "127.0.0.1", PORT: new URL(address).port },
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(without.status).toBe(1);
    expect(without.stderr).toContain(
      "These settings are missing or wrong: API_URL",
    );
    const assets = path.join(cwd, ".output/public/assets");
    expect(
      readdirSync(assets).filter((name) =>
        readFileSync(path.join(assets, name), "utf8").includes("API_URL"),
      ),
    ).toStrictEqual([]);
  },
);

test("a page that is made while the app is built needs no settings of the server", async () => {
  expect.hasAssertions();
  const files = appFiles("");
  const { cwd } = await startBuilt(
    {
      ...files,
      "vite.config.ts": files["vite.config.ts"].replace(
        "webConfig()",
        'webConfig({ routeRules: { "/plain": { prerender: true } } })',
      ),
      "src/lib/env.ts": `
        import { z } from "zod";
        import { readEnv } from "#/lib/server-env.ts";
        export const getEnv = () => ${CHECKED};`,
    },
    { API_URL: "http://127.0.0.1:1" },
  );
  expect(readdirSync(path.join(cwd, ".output/public/plain"))).toContain(
    "index.html",
  );
});

test("every answer has the protection headers once, and nobody may keep a page or data without a rule of its own, whatever the app says and however it fails", async () => {
  expect.hasAssertions();
  const { address: api } = apiThatFails({ broken: { status: 500, server: 9 } });
  const files = appFiles(api);
  const app = await startApp({
    ...files,
    "vite.config.ts": `
      import { webConfig } from "./src/lib/web-config.ts";
      export default webConfig({ routeRules: { "/**": { headers: { "x-all": "1" } }, "/once": { headers: { "cache-control": "public, max-age=600" } }, "/proxied": { proxy: "${api}page/html", headers: { "cache-control": "public, max-age=600" } } } });`,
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
    "src/routes/moved.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/moved")({ server: { handlers: { GET: ({ request }) => Response.redirect(new URL("/once", request.url)) } } });`,
    "src/routes/data.$kind.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/data/$kind")({ server: { handlers: { GET: ({ params: { kind } }) => Response.json("Anna", { status: kind === "refused" ? 403 : 200, headers: kind === "own" ? { "cache-control": "public, max-age=60", "x-frame-options": "SAMEORIGIN", "referrer-policy": "no-referrer" } : {} }) } } });`,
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
    "moved",
  ];
  const answers = visits.map(async (kind) => {
    const answer = await fetch(`${app}/${kind}`, { redirect: "manual" });
    const text = await answer.text();
    const isApp = text.includes("jigoPage");
    const kept = [kind, answer.status, answer.headers.get("cache-control")];
    const safe = [
      "x-frame-options",
      "x-content-type-options",
      "referrer-policy",
      "x-all",
    ].map((name) => answer.headers.get(name));
    return { kept: [...kept, isApp], safe };
  });
  const seen = await Promise.all(answers);
  const safe = ["DENY", "nosniff", "strict-origin-when-cross-origin", "1"];
  expect(seen.map((each) => each.safe)).toStrictEqual(
    visits.map((kind) =>
      kind === "data/own"
        ? ["SAMEORIGIN", "nosniff", "no-referrer", "1"]
        : safe,
    ),
  );
  expect(seen.map((each) => each.kept)).toStrictEqual([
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
    ["moved", 302, "private, no-store", false],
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
    return numbers(0, 60 + (globalThis.newOnes ?? 0));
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
      const move = async () => {
        await page.locator(box).evaluate((each, to) => {
          each.scrollTop = to;
        }, place);
        await page.waitForTimeout(20);
        return top();
      };
      await expect.poll(move, { timeout: 5000 }).toBe(place);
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
    const { page, top, goTo } = await open("list/4000");
    await goTo(1500);
    await page.reload({ waitUntil: "commit" });
    await page.getByText("waiting").waitFor();
    await page.waitForFunction("globalThis.isRendered");
    await page.evaluate(`void router.navigate({ to: "/next" })`);
    await page.getByText("on its way").waitFor();
    await page.waitForTimeout(500);
    await expect(top()).resolves.toBe(0);
    await page.goBack();
    await expect.poll(top, { timeout: 10_000 }).toBe(1500);
  };
  const leavesRowEarly = async () => {
    const { page } = await open("boxRow/4000");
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
        timeout: 10_000,
      })
      .toBe(1500);
  };
  const staysAtTop = async () => {
    const { page, top, goTo } = await open("list/4000");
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
    const { page, top, goTo } = await open("two/3000");
    const moveTo = async (place: number) => {
      await page.waitForFunction("globalThis.isRendered");
      await page.waitForTimeout(1500);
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
      const reload = async () => {
        await page.reload();
        await page.locator("#row0").waitFor();
        await page.waitForFunction("globalThis.isRendered");
        await page.waitForTimeout(500);
      };
      await goTo(1500);
      await reload();
      await expect(top()).resolves.toBe(1500);
      await goTo(end);
      await page.addInitScript("globalThis.newOnes = 5");
      await reload();
      await expect(top()).resolves.toBe(end + 300);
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

const FRAMES = {
  "src/routes/frame.tsx": `
    import { createFileRoute, Outlet } from "@tanstack/react-router";
    export const Route = createFileRoute("/frame")({ component: () => <><nav style={{ height: 200, overflow: "auto" }}><div style={{ height: 2000 }}>menu</div></nav><div data-page-box style={{ height: 500, overflow: "auto" }}><Outlet /></div></> });`,
  "src/routes/frame.team.$team.tsx": `
    import { createFileRoute, Outlet } from "@tanstack/react-router";
    export const Route = createFileRoute("/frame/team/$team")({ component: () => <><aside>every note</aside><Outlet /></> });`,
  "src/routes/frame.order.$id.tsx": `
    import { useEffect } from "react";
    import { createFileRoute } from "@tanstack/react-router";
    export const Route = createFileRoute("/frame/order/$id")({
      component: () => {
        const { id } = Route.useParams();
        useEffect(() => { if (id === "glide") document.querySelector(".box").scrollTo({ top: 900, behavior: "smooth" }); }, []);
        const box = <div className="box" data-scroll-restoration-id={id.startsWith("named") ? "list" : undefined} style={{ height: 400, overflow: "auto" }}><div style={{ height: 5000 }} /></div>;
        const last = <h1>order {id}</h1>;
        return { first: <main>{last}{box}</main>, glide: <main>{last}{box}</main>, tall: <main>{last}{box}<div style={{ height: 3000 }} /></main>, other: <main><div>tools</div>{box}{last}</main>, named1: <main>{last}{box}</main>, named2: <main><section>{box}</section>{last}</main> }[id];
      },
    });`,
  "src/routes/talks.tsx": `
    import { useLayoutEffect, useRef } from "react";
    import { createFileRoute } from "@tanstack/react-router";
    export const Route = createFileRoute("/talks")({ component: () => {
      const box = useRef(null);
      useLayoutEffect(() => { box.current.scrollTop = 900; }, []);
      return <section ref={box} data-page-box style={{ height: 400, overflow: "auto" }}><h1>all talks</h1><div style={{ height: 3000 }} /></section>;
    } });`,
  "src/routes/frame.slow.tsx": `
    import { createFileRoute } from "@tanstack/react-router";
    export const Route = createFileRoute("/frame/slow")({ loader: () => new Promise((resolve) => { globalThis.finishSlowPage = resolve; }), component: () => <><h1>slow page</h1><div style={{ height: 3000 }} /></> });`,
  "src/routes/frame.talk.tsx": `
    import { useLayoutEffect, useRef, useState } from "react";
    import { createFileRoute, useRouter } from "@tanstack/react-router";
    export const Route = createFileRoute("/frame/talk")({ component: () => {
      const router = useRouter();
      const [count, setCount] = useState(40);
      const box = useRef(null);
      useLayoutEffect(() => { box.current.scrollTop = box.current.scrollHeight; }, [count]);
      return <><button onClick={() => { void router.invalidate(); setTimeout(() => setCount((last) => last + 1), 150); }}>send</button><div ref={box} className="box" style={{ height: 400, overflow: "auto" }}>{Array.from({ length: count }, (_, index) => <p key={index} style={{ height: 60, margin: 0 }}>{index}</p>)}</div></>;
    } });`,
  "src/routes/frame.day.$kind.tsx": `
    import { Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
    import { createFileRoute } from "@tanstack/react-router";
    import { startReads, useRead } from "#/lib/reads.ts";
    const day = (kind) => ({ queryKey: ["day", kind], queryFn: async () => { await new Promise((resolve) => setTimeout(resolve, 900)); return Array.from({ length: 60 }, (_, index) => index); } });
    function Hours({ kind }) {
      const hours = useRead(day(kind));
      const list = useRef(null);
      const jump = () => { list.current.closest(".box").scrollTop = 420; };
      useLayoutEffect(() => { if (kind.startsWith("early")) jump(); }, []);
      useEffect(() => { if (kind === "timed") setTimeout(jump, 150); }, []);
      useEffect(() => { if (kind === "late-slow") { const end = performance.now() + 150; while (performance.now() < end); } if (kind.startsWith("late")) jump(); }, []);
      return <div ref={list}>{hours.map((hour) => <p key={hour} id={"row" + hour} style={{ height: 60, margin: 0 }}>{hour}</p>)}</div>;
    }
    const lastPart = { queryKey: ["last part"], queryFn: async () => { await new Promise((resolve) => setTimeout(resolve, 2600)); return "last part"; } };
    const LastPart = () => <p>{useRead(lastPart)}</p>;
    function Busy({ kind }) {
      const [ticks, setTicks] = useState(0);
      useEffect(() => { const timer = setInterval(() => setTicks((last) => last + 1), 100); return () => clearInterval(timer); }, []);
      return kind.endsWith("clock") ? <b key={ticks}>{ticks}</b> : Array.from({ length: ticks }, (_, index) => <p key={ticks - index} className="new" style={{ height: 60, margin: 0 }}>new {ticks - index}</p>);
    }
    export const Route = createFileRoute("/frame/day/$kind")({
      loader: ({ context, params }) => startReads(context.queryClient, day(params.kind)),
      component: () => {
        const { kind } = Route.useParams();
        return <main><h1>day {kind}</h1>{kind === "late-clock" && <Busy kind={kind} />}<div className="box" style={{ height: 400, overflow: "auto" }}>{/^(early-clock|clock|feed)$/.test(kind) && <Busy kind={kind} />}{kind.endsWith("bar") && <div style={{ position: "sticky", top: 190, height: 20 }}>bar</div>}<Suspense fallback={<div style={{ height: 3000 }} />}><Hours kind={kind} /></Suspense></div>{kind === "timed" && <Suspense fallback={null}><LastPart /></Suspense>}</main>;
      },
    });`,
  ...Object.fromEntries(
    [
      ["people", "people"],
      ["visits", "visits"],
      ["team", "team/$team"],
    ].map(([name = "", address = ""]) => [
      `src/routes/frame.${address.replaceAll("/", ".")}.$id.tsx`,
      `
    import { Suspense, useLayoutEffect, useRef } from "react";
    import { createFileRoute } from "@tanstack/react-router";
    import { startReads, useRead } from "#/lib/reads.ts";
    const list = (id) => ({ queryKey: ["${name}", id], queryFn: async () => { await new Promise((resolve) => setTimeout(resolve, id === "late" ? 600 : 0)); return Array.from({ length: 60 }, (_, index) => index); } });
    const Rows = ({ id }) => useRead(list(id)).map((each) => <p key={each} id={"row" + each} style={{ height: 60, margin: 0 }}>{each}</p>);
    export const Route = createFileRoute("/frame/${address}/$id")({
      loader: ({ context, params }) => startReads(context.queryClient, list(params.id)),
      component: () => {
        const { id } = Route.useParams();
        const box = useRef(null);
        useLayoutEffect(() => { if (id === "chat") box.current.scrollTop = 900; }, []);
        return <main><h1>${name} {id}</h1><div ref={box} className="box" style={{ height: 400, overflow: "auto" }}><div style={{ height: 1400 }} />${name === "visits" ? "<Suspense fallback={<p>waiting</p>}><Rows id={id} /></Suspense>" : "<Rows id={id} />"}</div><div style={{ height: 3000 }} /></main>;
      },
    });`,
    ]),
  ),
};

const scrollAfterTick = (place: number) =>
  `new Promise((resolve) => new MutationObserver((_, ticks) => { ticks.disconnect(); document.querySelector(".box").scrollTop = ${place}; resolve(); }).observe(document.querySelector("main"), { childList: true, subtree: true }))`;
const SPOT = `const spot = document.querySelector("main").appendChild(document.createElement("i"))`;
const ICON = `const spot = document.querySelector("main").appendChild(document.createElementNS("http://www.w3.org/2000/svg", "svg"))`;
const touch = (type: string, fingers: number) =>
  `spot.dispatchEvent(new TouchEvent("${type}", { bubbles: true, touches: Array.from({ length: ${fingers} }, () => new Touch({ identifier: 1, target: spot })) }))`;

const loadScriptsLate = async (page: Page) =>
  page.route("**/*.js", async (route) => {
    await Bun.sleep(1000);
    await route.continue();
  });

test("a new page opens at its own start when pages scroll in a box, and Back and a reload find the old place", async () => {
  expect.hasAssertions();
  const app = await startApp({ ...appFiles(""), ...FRAMES });
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const open = async (from: string) => {
    const page = await browser.newPage(PERSON);
    const scrollTo = async (menu: number, frame: number, box: number) => {
      await page.evaluate(
        `[["nav", ${menu}], ["[data-page-box]", ${frame}], [".box", ${box}]].forEach(([name, to]) => { document.querySelector(name).scrollTop = to; })`,
      );
      await page.waitForTimeout(200);
    };
    const shows = async (address: string, wanted: number[]) => {
      const name = address.replace("/", " ");
      await page.getByRole("heading", { name }).waitFor();
      await page.locator("#row59").waitFor();
      await page.waitForTimeout(300);
      await expect(
        page.evaluate(
          `["nav", "[data-page-box]", ".box"].map((each) => document.querySelector(each).scrollTop)`,
        ),
      ).resolves.toStrictEqual(wanted);
    };
    const goTo = async (options: Record<string, unknown>) =>
      page.evaluate(`void router.navigate(${JSON.stringify(options)})`);
    await page.goto(`${app}/frame/${from}`);
    await page.waitForFunction("globalThis.isRendered");
    await page.locator("#row59").waitFor();
    await scrollTo(700, 800, 1500);
    return { page, scrollTo, shows, goTo };
  };
  const openBox = async (from: string) => {
    const page = await browser.newPage(PERSON);
    const boxAt = async () =>
      page.evaluate(`document.querySelector(".box")?.scrollTop`);
    const scrollBox = async (place: number) => {
      await page.evaluate(
        `document.querySelector(".box").scrollTop = ${place}`,
      );
      await page.waitForTimeout(200);
    };
    const goTo = async (options: Record<string, unknown>) =>
      page.evaluate(`void router.navigate(${JSON.stringify(options)})`);
    await page.goto(`${app}/frame/${from}`);
    await page.waitForFunction("globalThis.isRendered");
    return { page, boxAt, scrollBox, goTo };
  };
  const goes = async (from: string, to: string, boxStart = 0) => {
    const { page, scrollTo, shows, goTo } = await open(from);
    await goTo({ to: `/frame/${to}` });
    await shows(to, [700, 0, boxStart]);
    await scrollTo(700, 200, 300);
    await page.goBack();
    await shows(from, [700, 800, 1500]);
    await page.goForward();
    await shows(to, [700, 200, 300]);
    await page.reload();
    await shows(to, [700, 200, 300]);
    await page.goBack();
    await shows(from, [700, 800, 1500]);
    await page.reload();
    await shows(from, [700, 800, 1500]);
  };
  const goesOnAfterReload = async (to: string) => {
    const { page, goTo, boxAt, scrollBox } = await openBox("order/first");
    await scrollBox(1500);
    await loadScriptsLate(page);
    await page.reload();
    await page.waitForFunction("globalThis.isRendered");
    await expect(boxAt()).resolves.toBe(1500);
    await goTo({ to: `/frame/order/${to}` });
    await page.getByRole("heading", { name: `order ${to}` }).waitFor();
    await page.waitForTimeout(200);
    await expect(boxAt()).resolves.toBe(0);
    await page.goBack();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(1500);
  };
  const putsFrameAtTopAfterReload = async () => {
    const { page, goTo } = await openBox("order/tall");
    const frameAt = async () =>
      page.evaluate(`document.querySelector("[data-page-box]").scrollTop`);
    await page.evaluate(
      `document.querySelector("[data-page-box]").scrollTop = 800`,
    );
    await page.waitForTimeout(200);
    await loadScriptsLate(page);
    await page.reload();
    await page.waitForFunction("globalThis.isRendered");
    await expect(frameAt()).resolves.toBe(800);
    await goTo({ to: "/frame/people/a" });
    await page.locator("#row59").waitFor();
    await page.waitForTimeout(200);
    await expect(frameAt()).resolves.toBe(0);
  };
  const letsNewPageGlide = async () => {
    const { goTo, boxAt } = await openBox("order/first");
    await goTo({ to: "/frame/order/glide" });
    await expect.poll(boxAt, { timeout: 5000 }).toBe(900);
  };
  const scrollsBeforeStart = async () => {
    const page = await browser.newPage({
      ...PERSON,
      viewport: { width: 800, height: 300 },
    });
    await loadScriptsLate(page);
    await page.goto(`${app}/frame/people/a`, { waitUntil: "commit" });
    await page.locator("#row59").waitFor();
    await page.evaluate("scrollTo(0, 250)");
    await page.waitForFunction("globalThis.isRendered");
    await page.waitForTimeout(300);
    await expect(page.evaluate("scrollY")).resolves.toBe(250);
  };
  const goesToMark = async (to: string) => {
    const { page, goTo } = await open("people/a");
    await goTo({ to: `/frame/${to}`, hash: "row9" });
    await page.getByRole("heading", { name: to.replace("/", " ") }).waitFor();
    const fromTopOfBox = async () =>
      page.evaluate(
        `document.querySelector("#row9").getBoundingClientRect().top - document.querySelector(".box").getBoundingClientRect().top`,
      );
    await page.locator("#row9").waitFor();
    await expect.poll(fromTopOfBox, { timeout: 5000 }).toBe(0);
  };
  const opensAtTop = async (from: string, to: string) => {
    const { page, goTo, boxAt, scrollBox } = await openBox(from);
    await scrollBox(1500);
    await goTo({ to: `/frame/${to}` });
    await page.getByRole("heading", { name: to.replace("/", " ") }).waitFor();
    await page.waitForTimeout(200);
    await expect(boxAt()).resolves.toBe(0);
    await page.goBack();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(1500);
  };
  const findsPersonInDay = async (kind: string, place: number, press = "") => {
    const { page, goTo, boxAt, scrollBox } = await openBox(`day/${kind}`);
    await page.locator("#row59").waitFor();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(420);
    await scrollBox(place);
    await goTo({ to: "/frame/order/first" });
    await page.getByRole("heading", { name: "order first" }).waitFor();
    await page.reload();
    await page.waitForFunction("globalThis.isRendered");
    await page.evaluate(press);
    await page.goBack();
    const isThere = async () => {
      await page.locator("#row59").waitFor();
      await page.waitForTimeout(400);
      expect({ kind, press, at: await boxAt() }).toStrictEqual({
        kind,
        press,
        at: place,
      });
    };
    await isThere();
    await page.reload();
    await isThere();
  };
  const comesBackTo = async (address: string) => {
    const { page, goTo, boxAt, scrollBox } = await openBox(address);
    await page.locator("#row59").waitFor();
    await scrollBox(1500);
    await goTo({ to: "/frame/order/first" });
    await page.getByRole("heading", { name: "order first" }).waitFor();
    return { page, boxAt, scrollBox };
  };
  const leavesPersonOnBusyPage = async () => {
    const { page, boxAt, scrollBox } = await comesBackTo("day/clock");
    await page.goBack();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(1500);
    await page.waitForTimeout(1500);
    await page.evaluate(scrollAfterTick(700));
    await page.waitForTimeout(500);
    await expect(boxAt()).resolves.toBe(700);
    await scrollBox(700);
    await page.reload();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(700);
  };
  const leavesPersonOnShorterPage = async () => {
    const { page, boxAt } = await comesBackTo("day/late-clock");
    await page.goBack();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(1500);
    await page.evaluate(
      `document.querySelectorAll(".box p:nth-child(n + 16)").forEach((row) => row.remove())`,
    );
    await page.waitForTimeout(1000);
    await page.evaluate(scrollAfterTick(100));
    await page.waitForTimeout(500);
    await expect(boxAt()).resolves.toBe(100);
  };
  const opensNewBoxAtItsOwnPlace = async () => {
    const { page, goTo } = await openBox("people/a");
    await goTo({ to: "/talks" });
    await page.getByRole("heading", { name: "all talks" }).waitFor();
    await page.waitForTimeout(300);
    await expect(
      page.evaluate(`document.querySelector("[data-page-box]").scrollTop`),
    ).resolves.toBe(900);
  };
  const leavesPersonWhoHolds = async (press: string) => {
    const { page, boxAt, scrollBox } = await comesBackTo("day/plain");
    if (press === "") {
      await page.mouse.move(5, 5);
      await page.mouse.down();
    }
    await page.evaluate(press);
    await page.goBack();
    await page.locator("#row59").waitFor();
    await scrollBox(700);
    await page.waitForTimeout(500);
    await expect(boxAt()).resolves.toBe(700);
  };
  const findsPersonWhileLoading = async () => {
    const { page, boxAt, scrollBox } = await openBox("day/timed");
    await page.getByText("last part").waitFor();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(420);
    await scrollBox(130);
    await page.reload({ waitUntil: "commit" });
    await page.locator("#row59").waitFor();
    await page.waitForTimeout(600);
    await expect(page.evaluate("document.readyState")).resolves.toBe("loading");
    await expect(boxAt()).resolves.toBe(130);
  };
  const keepsRowWhenOneIsAdded = async () => {
    const { page, boxAt } = await comesBackTo("day/plain");
    await page.goBack();
    await expect.poll(boxAt, { timeout: 5000 }).toBe(1500);
    await page.waitForTimeout(600);
    await page.evaluate(
      `{ const row = document.createElement("p"); row.style = "height: 60px; margin: 0"; document.querySelector(".box").prepend(row); }`,
    );
    await page.waitForTimeout(300);
    await expect(boxAt()).resolves.toBe(1560);
  };
  const keepsHiddenMenu = async () => {
    const { page, goTo } = await open("people/a");
    const nav = `document.querySelector("nav")`;
    await page.evaluate(`${nav}.style.display = "none"`);
    await goTo({ to: "/frame/visits/a" });
    await page.getByRole("heading", { name: "visits a" }).waitFor();
    await page.evaluate(`${nav}.style.display = ""; ${nav}.scrollTop = 50`);
    await page.waitForTimeout(200);
    await page.goBack();
    await expect
      .poll(async () => page.evaluate(`${nav}.scrollTop`), { timeout: 5000 })
      .toBe(700);
  };
  const followsChat = async (leaveMenu: string) => {
    const { page, scrollBox } = await openBox("talk");
    for (const last of ["40", "41", "42"]) {
      if (last === "42") {
        await page.keyboard.press("a");
        await scrollBox(300);
        await page.evaluate(
          `{ const menu = document.body.appendChild(document.createElement("menu")); menu.style = "height: 50px; overflow: auto"; menu.innerHTML = "<div style='height: 500px'></div>"; menu.scrollTop = 40; }`,
        );
        await page.waitForTimeout(100);
        await page.evaluate(`document.querySelector("menu")${leaveMenu}`);
      }
      await page.getByText("send").evaluate((button) => {
        button.click();
      });
      await page.locator(".box p", { hasText: last }).waitFor();
      await page.waitForTimeout(100);
      await expect(
        page.evaluate(
          `(({ scrollHeight, clientHeight, scrollTop }) => scrollHeight - clientHeight - scrollTop)(document.querySelector(".box"))`,
        ),
      ).resolves.toBe(0);
    }
  };
  const scrollsWhileNextPageLoads = async () => {
    const { page, goTo } = await openBox("people/a");
    await page.locator("#row59").waitFor();
    await goTo({ to: "/frame/slow" });
    await page.waitForFunction("globalThis.finishSlowPage");
    await page.evaluate(
      `document.querySelector("[data-page-box]").scrollTop = 800`,
    );
    await page.waitForTimeout(200);
    await page.evaluate("finishSlowPage()");
    await page.getByRole("heading", { name: "slow page" }).waitFor();
    await page.waitForTimeout(200);
    await expect(
      page.evaluate(`document.querySelector("[data-page-box]").scrollTop`),
    ).resolves.toBe(0);
  };
  const keepsRowInFeed = async () => {
    const { page, boxAt } = await comesBackTo("day/feed");
    await page.goBack();
    await expect.poll(boxAt, { timeout: 5000 }).toBeGreaterThan(1400);
    await page.waitForTimeout(800);
    const firstRow = async () =>
      page.evaluate(
        `[...document.querySelectorAll(".box p")].find((row) => row.getBoundingClientRect().bottom > document.querySelector(".box").getBoundingClientRect().top + 1).textContent`,
      );
    const row = await firstRow();
    await page.waitForTimeout(1000);
    await expect(firstRow()).resolves.toBe(row);
  };
  const keepsMenuOfHiddenFrame = async () => {
    const { page, shows, goTo } = await open("people/a");
    await goTo({ to: "/frame/people/late" });
    await page.waitForFunction("location.pathname.endsWith('late')");
    await page.waitForTimeout(200);
    await goTo({ to: "/frame/visits/a" });
    await shows("visits/a", [700, 0, 0]);
    await page.goBack();
    await shows("people/late", [700, 0, 0]);
  };
  const keepsTheRest = async () => {
    const { page, shows, goTo } = await open("team/7/a");
    const parts = ["nav", "[data-page-box]", "aside", "main"];
    const mark = `${JSON.stringify(parts)}.forEach((each) => { document.querySelector(each).isOld = true; })`;
    const old = async () =>
      page.evaluate(
        `${JSON.stringify(parts)}.filter((each) => document.querySelector(each).isOld)`,
      );
    await page.evaluate(mark);
    await goTo({ to: ".", search: { q: "1" }, resetScroll: false });
    await page.waitForFunction("location.search !== ''");
    await shows("team/a", [700, 800, 1500]);
    await expect(old()).resolves.toStrictEqual(parts);
    await goTo({ to: "/frame/team/7/b" });
    await shows("team/b", [700, 0, 0]);
    await expect(
      page.evaluate("router.options.scrollToTopSelectors[0]"),
    ).resolves.toBe("aside");
    await expect(old()).resolves.toStrictEqual(parts.slice(0, 3));
  };
  await Promise.all([
    goes("people/a", "people/b"),
    goes("people/a", "people/late"),
    goes("people/late", "visits/late"),
    goes("visits/a", "visits/late"),
    goes("visits/a", "people/a"),
    goes("people/a", "visits/chat", 900),
    goesOnAfterReload("named1"),
    goesOnAfterReload("other"),
    putsFrameAtTopAfterReload(),
    letsNewPageGlide(),
    scrollsBeforeStart(),
    goesToMark("visits/a"),
    goesToMark("visits/late"),
    goesToMark("people/late"),
    keepsTheRest(),
    opensAtTop("order/first", "order/other"),
    opensAtTop("order/named1", "order/named2"),
    findsPersonInDay("early", 0),
    findsPersonInDay("early", 130),
    findsPersonInDay("late", 0),
    findsPersonInDay("early-clock", 130),
    leavesPersonOnBusyPage(),
    leavesPersonOnShorterPage(),
    opensNewBoxAtItsOwnPlace(),
    findsPersonInDay("early-bar", 130),
    findsPersonInDay("late-clock", 130),
    findsPersonInDay("late-slow", 130),
    findsPersonInDay(
      "early",
      130,
      `for (const type of ["pointerdown", "pointercancel"]) dispatchEvent(new PointerEvent(type, { pointerType: "mouse", buttons: 1 }))`,
    ),
    findsPersonInDay(
      "early",
      130,
      `${SPOT}; ${touch("touchstart", 1)}; spot.remove(); ${touch("touchend", 0)}`,
    ),
    leavesPersonWhoHolds(""),
    leavesPersonWhoHolds(`${SPOT}; ${touch("touchstart", 1)}`),
    followsChat(".className = 'open'"),
    followsChat(".remove()"),
    followsChat(".style.display = 'none'"),
    findsPersonWhileLoading(),
    keepsRowWhenOneIsAdded(),
    keepsHiddenMenu(),
    findsPersonInDay(
      "early",
      130,
      `${ICON}; ${touch("touchstart", 1)}; spot.remove(); ${touch("touchend", 0)}`,
    ),
    scrollsWhileNextPageLoads(),
    keepsRowInFeed(),
    keepsMenuOfHiddenFrame(),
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

test("a title that comes from a read shows when the read ends, and never on another page", async () => {
  expect.hasAssertions();
  const app = await startApp({
    ...appFiles(""),
    "src/routes/fixed.tsx": `
      import { createFileRoute } from "@tanstack/react-router";
      export const Route = createFileRoute("/fixed")({ head: () => ({ meta: [{ title: "Fixed" }] }), component: () => <h1>fixed</h1> });`,
    "src/routes/person.$id.tsx": `
      import { Suspense } from "react";
      import { createFileRoute } from "@tanstack/react-router";
      import { startReads, useRead } from "#/lib/reads.ts";
      const person = (id) => ({ queryKey: ["person", id], queryFn: async () => { await new Promise((resolve) => setTimeout(resolve, 900)); return "Name " + id; } });
      const Header = ({ id }) => { const name = useRead(person(id)); return <><title>{name}</title><h1>{name}</h1></>; };
      export const Route = createFileRoute("/person/$id")({
        head: () => ({ meta: [{ title: "Person" }] }),
        loader: ({ context, params }) => startReads(context.queryClient, person(params.id)),
        component: () => <Suspense fallback={<p>waiting</p>}><Header id={Route.useParams().id} /></Suspense>,
      });`,
  });
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const page = await browser.newPage(PERSON);
  const shows = async (text: string, title: string) => {
    await page.locator("h1, p", { hasText: text }).waitFor();
    await expect.poll(async () => page.title(), { timeout: 500 }).toBe(title);
  };
  const goTo = async (to: string) =>
    page.evaluate(`void router.navigate({ to: "${to}" })`);
  await page.goto(`${app}/person/a`, { waitUntil: "commit" });
  await shows("waiting", "Person");
  await shows("Name a", "Name a");
  await page.waitForFunction("globalThis.isRendered");
  await goTo("/person/b");
  await shows("waiting", "Person");
  await shows("Name b", "Name b");
  await goTo("/fixed");
  await shows("fixed", "Fixed");
  await page.goBack();
  await shows("Name b", "Name b");
  await page.reload({ waitUntil: "commit" });
  await shows("Name b", "Name b");
  await page.waitForFunction("globalThis.isRendered");
  await goTo("/fixed");
  await shows("fixed", "Fixed");
}, 60_000);
