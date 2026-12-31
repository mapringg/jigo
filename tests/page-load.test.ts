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
    import { createRouter } from "@tanstack/react-router";
    import { setupRouterSsrQueryIntegration } from "@tanstack/react-router-ssr-query";
    import { queryClientWith } from "#/lib/query-client.ts";
    import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
    import { routeTree } from "#/route-tree.gen.ts";
    const Failed = ({ error: { status, code, answer, digest } }) => <p role="status">{["failed", status, code, answer, digest].filter(Boolean).join(" ")}</p>;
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
  "src/routes/$kind.tsx": `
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
    export const Route = createFileRoute("/$kind")({
      loader: ({ context, params }) => startReads(context.queryClient, notes(params.kind)),
      component: () => <p role="status">{useRead(notes(Route.useParams().kind))}</p>,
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

async function startApp(api: string) {
  const shared = readdirSync(SHARED).map((name) => [
    `src/lib/${name}`,
    readFileSync(path.join(SHARED, name), "utf8"),
  ]);
  const cwd = tree({ ...appFiles(api), ...Object.fromEntries(shared) });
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
  await expect.poll(status, { timeout: 10_000 }).toBe(404);
  return address;
}

test("a read that fails while the server renders is asked for once more by the browser, and an error shows its ID but never its message", async () => {
  expect.hasAssertions();
  const { address, asked } = apiThatFails({
    once: { status: 503, server: 1 },
    onServer: { status: 503, server: 9 },
    always: { status: 503, server: 9, browser: 9 },
    refused: { status: 409, server: 9 },
    broken: { status: 500, server: 9 },
    markedBroken: { status: 500, server: 9 },
    signedOut: { status: 401, server: 9 },
  });
  const app = await startApp(address);
  const browser = await chromium.launch();
  onTestFinished(async () => browser.close());
  const visit = async (kind: string) => {
    const page = await browser.newPage();
    const tells = page
      .waitForResponse(`${app}/${kind}`)
      .then(async (answer) => answer.text())
      .then((text) => text.includes("secret"));
    await page.goto(`${app}/${kind}`);
    const shown = await page.getByRole("status").textContent();
    const askers = asked
      .filter((each) => each.startsWith(`${kind} `))
      .map((each) => each.replace(`${kind} `, ""));
    return { shown, askers, tells: await tells };
  };
  await expect(
    Promise.all(
      ["once", "onServer", "always", "refused", "broken", "markedBroken"].map(
        async (kind) => visit(kind),
      ),
    ),
  ).resolves.toStrictEqual([
    { shown: "every note", askers: ["server", "server"], tells: false },
    {
      shown: "every note",
      askers: ["server", "server", "browser"],
      tells: false,
    },
    {
      shown: "failed 503 down none",
      askers: ["server", "server", "browser"],
      tells: false,
    },
    { shown: "failed 409 down none", askers: ["server"], tells: false },
    { shown: "failed", askers: ["server"], tells: false },
    { shown: "failed 3f2a-91c", askers: ["server"], tells: false },
  ]);
  const page = await browser.newPage();
  await page.goto(`${app}/signedOut`);
  await page.waitForURL(`${app}/signin`);
  expect(asked.filter((each) => each.startsWith("signedOut "))).toStrictEqual([
    "signedOut server",
  ]);
});
