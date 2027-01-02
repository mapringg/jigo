import { spawn, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { reservePorts } from "../../tools/launcher/ports.ts";
import { tree } from "../tree.ts";
import { linkModules } from "./linked-modules.ts";

const JIGO = path.join(import.meta.dirname, "../..");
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
