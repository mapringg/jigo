import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { LaunchOptions, Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { tree } from "../tree.ts";
import { linkModules } from "./linked-modules.ts";

const JIGO = path.join(import.meta.dirname, "../..");
const SHARED = path.join(JIGO, "src/shared");
const HTML = { "content-type": "text/html" };

const APP = `
  import { keepPreviousData, MutationObserver as Saver, QueryClientProvider, QueryErrorResetBoundary, useMutation, useQuery } from "@tanstack/react-query";
  import { Component, Suspense, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { queryClientWith } from "#/lib/query-client.ts";
  import { createApiFetch } from "#/lib/api-client.ts";
  import { useRead } from "#/lib/reads.ts";
  import { RequestError } from "#/lib/request-error.ts";
  import { leaveWhenSignedOut, reportSignedOut } from "#/lib/signed-out.ts";
  const way = new URLSearchParams(location.search).get("way");
  const ask = async (method) => {
    const answer = await fetch("/api/notes", { method });
    if (!answer.ok) throw new RequestError({ status: answer.status });
    return answer.text();
  };
  const client = queryClientWith();
  globalThis.client = client;
  globalThis.early = reportSignedOut().catch(({ message }) => message);
  globalThis.report = () => { globalThis.end = "none yet"; void reportSignedOut().then(() => { globalThis.end = "stays"; }); };
  const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  globalThis.failLate = async (key, status) => {
    const old = client.getQueryData([key]);
    const put = () => { client.setQueryData([key], old); client.setQueriesData({ queryKey: [key] }, old); };
    const refresh = async () => { put(); await client.invalidateQueries(); put(); };
    const saver = new Saver(client, {
      scope: { id: "one" },
      onMutate: async () => { client.setQueryData([key], old + " and more"); await later(300); put(); },
      mutationFn: async () => { await later(300); put(); if (status !== 200) throw new RequestError({ status }); },
      onSuccess: refresh, onError: refresh, onSettled: put,
    });
    saver.subscribe(() => {});
    const saving = saver.mutate(undefined, { onSuccess: put, onError: put, onSettled: put });
    const queue = new Saver(client, { scope: { id: "one" }, mutationFn: () => fetch("/api/queued", { method: "POST" }) });
    globalThis.drawAgain = () => queue.setOptions({ ...queue.options, gcTime: 1000 });
    globalThis.queued = queue.mutate().then(() => "sent", ({ code }) => code);
    await saving.catch(put);
    put();
    globalThis.hasEnded = true;
  };
  globalThis.saveTwice = () => {
    for (const ms of [50, 60]) void new Saver(client, { mutationFn: () => later(ms), onSuccess: () => client.invalidateQueries() }).mutate();
  };
  const forget = { forgetsAll: () => sessionStorage.clear(), clears: () => client.clear(), clearsPages: () => client.clear(), clearsNested: () => client.clear() }[way];
  leaveWhenSignedOut(client, { person: null, forget, signInAddress: () => way === "saysLate" ? new Promise((resolve) => setTimeout(resolve, 500, "/signin")) : way === "neverSays" ? new Promise(() => {}) : way === "isSignIn" ? "/notes" : "/signin" });
  class Boundary extends Component {
    state = { hasFailed: false };
    static getDerivedStateFromError() { return { hasFailed: true }; }
    render() {
      const retry = () => { this.props.reset(); this.setState({ hasFailed: false }); };
      return this.state.hasFailed ? <button onClick={retry}>Try again</button> : this.props.children;
    }
  }
  const session = { queryKey: ["session"], queryFn: () => ask("GET") };
  const Notes = () => <p role="status" style={{ height: way === "tall" || way === "late" ? 5000 : "auto" }}>{useRead({ queryKey: ["notes"], queryFn: () => way === "clearsNested" ? client.query(session) : ask("GET") })}</p>;
  const Late = () => <p>{useRead({ queryKey: ["late"], queryFn: async () => (await fetch("/api/late")).text() })}</p>;
  const Pages = () => {
    const [page, setPage] = useState(1);
    const { data, error } = useQuery({ queryKey: ["pages", page], enabled: page < 3, placeholderData: keepPreviousData, queryFn: () => page === 1 ? ask("GET") : new Promise(() => {}) });
    return <><button onClick={() => setPage(page + 1)}>Next</button><p>{error ? "failed" : data ?? "nothing"}</p></>;
  };
  const Asks = () => {
    const { data, error } = useQuery({ queryKey: ["asks"], queryFn: async (context) => { await context.client.query(session); return ask("GET"); } });
    return <p>{error ? "failed" : data}</p>;
  };
  const Paint = () => {
    const [typed, setTyped] = useState("");
    const { data = "" } = useQuery({ queryKey: ["painted"], queryFn: () => ask("GET") });
    const { mutate, variables = "" } = useMutation({ mutationFn: () => fetch("/api/slow") });
    const type = () => { setTyped(data); mutate(data); };
    return <><button onClick={type}>Type</button><p id="typed">{typed}</p>{[data, typed, variables].map((text, index) => <div key={index} style={{ height: 100, background: text.startsWith("Anna") ? "rgb(255,0,0)" : "white" }} />)}</>;
  };
  const Save = () => { const { mutate } = useMutation({ mutationFn: () => ask("POST") }); return <button onClick={() => mutate()}>Save</button>; };
  globalThis.saveLater = () => { setTimeout(() => { void new Saver(client, { mutationFn: () => fetch("/api/autosave", { method: "POST" }) }).mutate().catch(() => {}); }, 1200); };
  const send = createApiFetch({ address: "" });
  globalThis.saveInSteps = () => {
    const post = (path) => send(path, { method: "POST" });
    void new Saver(client, { mutationFn: async () => { await post("/api/slow"); await post("/api/secondStep"); } }).mutate().catch(() => {});
    setTimeout(() => { void fetch("/api/plainLater", { method: "POST" }); }, 1200);
  };
  createRoot(document.getElementById("app")).render(
    <QueryClientProvider client={client}>
      <Save />
      {way?.toLowerCase().endsWith("pages") && <Pages />}
      {way === "painted" && <Paint />}
      {way?.startsWith("asks") && <Asks />}
      {way === "asksTwice" && <Asks />}
      {way === "late" && <Boundary reset={() => {}}><Suspense fallback="late"><Late /></Suspense></Boundary>}
      <QueryErrorResetBoundary>{({ reset }) => <Boundary reset={reset}><Suspense fallback="waiting"><Notes /></Suspense></Boundary>}</QueryErrorResetBoundary>
    </QueryClientProvider>,
  );`;

async function script(app = APP) {
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }',
    "app.tsx": app,
    ...Object.fromEntries(
      readdirSync(SHARED).map((name) => [
        `lib/${name}`,
        readFileSync(path.join(SHARED, name), "utf8"),
      ]),
    ),
  });
  linkModules(cwd);
  const built = await Bun.build({
    entrypoints: [path.join(cwd, "app.tsx")],
    target: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  return built.outputs[0]?.text() ?? "";
}

type SignIn = "form" | "slow" | "never" | "nothing" | "returns" | "far";

async function start(options: LaunchOptions = {}) {
  const code = await script();
  const now = {
    isSignedIn: true,
    note: "Anna's note",
    signIn: "form" as SignIn,
    back: "/notes",
    readMs: 0,
    loadMs: 0,
    isDown: false,
  };
  const statusNow = () => {
    if (now.isDown) {
      return 500;
    }
    return now.isSignedIn ? 200 : 401;
  };
  const loads: string[] = [];
  const asked: string[] = [];
  const far = Bun.serve({
    port: 0,
    fetch: ({ url }) =>
      new Response(
        `<meta name="referrer" content="no-referrer"><script>location.replace("http://127.0.0.1:${new URL(url).searchParams.get("back")}/notes")</script>`,
        { headers: HTML },
      ),
  });
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: async ({ url }) => {
      const { pathname, port } = new URL(url);
      if (pathname === "/app.js") {
        return new Response(code, {
          headers: { "content-type": "text/javascript" },
        });
      }
      if (pathname === "/api/late") {
        await Bun.sleep(1500);
        return new Response("Anna's late note");
      }
      if (pathname === "/api/slow") {
        await Bun.sleep(2000);
        return new Response("saved");
      }
      if (pathname.startsWith("/api/")) {
        asked.push(pathname);
        await Bun.sleep(now.readMs);
        return new Response(now.note, {
          status: statusNow(),
        });
      }
      loads.push(pathname);
      if (pathname !== "/signin") {
        await Bun.sleep(now.loadMs);
        const body =
          pathname === "/notes"
            ? '<div id="app"></div><script type="module" src="/app.js"></script>'
            : "another page";
        return new Response(`<body>${body}</body>`, {
          headers: HTML,
        });
      }
      if (now.signIn === "never") {
        await Bun.sleep(60_000);
      }
      if (now.signIn === "slow") {
        await Bun.sleep(2000);
      }
      if (now.signIn === "nothing") {
        return new Response(null, { status: 204 });
      }
      if (now.signIn === "far") {
        return Response.redirect(`http://localhost:${far.port}/?back=${port}`);
      }
      const next =
        now.signIn === "returns"
          ? `<script>location.replace("${now.back}")</script>`
          : "the sign-in form";
      return new Response(`<body>${next}</body>`, { headers: HTML });
    },
  });
  const browser = await chromium.launch(options);
  onTestFinished(async () => {
    await browser.close();
    await Promise.all([web.stop(true), far.stop(true)]);
  });
  const open = async (refused: readonly string[] = []) => {
    const context = await browser.newContext({ baseURL: web.url.origin });
    context.setDefaultTimeout(5000);
    await context.addInitScript(`
      const refuse = () => { throw new DOMException("no", "SecurityError"); };
      if (${refused.includes("storage")}) Object.defineProperty(globalThis, "sessionStorage", { get: refuse });
      if (${refused.includes("room")}) Storage.prototype.setItem = refuse;
      if (${refused.includes("cookies")}) Object.defineProperty(Document.prototype, "cookie", { get: () => "", set: () => {} });`);
    return context.newPage();
  };
  return { now, loads, asked, open };
}

const NOTE = "Anna's note";
const isShown = async (page: Page) => (await page.getByText(NOTE).count()) > 0;
const save = async (page: Page) =>
  page.getByText("Save").dispatchEvent("click");
const hidden = async (page: Page) => {
  await page.getByText("Try again").waitFor();
  return !(await isShown(page));
};
const showNotes = async (page: Page, way = "") => {
  await page.goto(`/notes?way=${way}`);
  await page.getByRole("status").getByText(NOTE).waitFor();
};

test("a person who stops the sign-in page sees no old data, and the next save leaves again", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  const page = await open();
  await showNotes(page);
  Object.assign(now, { isSignedIn: false, signIn: "never" });
  await save(page);
  await expect.poll(() => loads.at(-1), { timeout: 5000 }).toBe("/signin");
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.stopLoading");
  await expect(hidden(page)).resolves.toBe(true);
  now.signIn = "form";
  await save(page);
  await page.getByText("the sign-in form").waitFor();
});

test("an old save never brings hidden data back on a page that can't be left", async () => {
  expect.hasAssertions();
  const { now, asked, open } = await start();
  for (const status of [200, 500]) {
    now.isSignedIn = true;
    const page = await open(["storage", "cookies"]);
    await showNotes(page, "asks");
    await expect
      .poll(async () => page.getByText(NOTE).count(), { timeout: 5000 })
      .toBe(2);
    now.isSignedIn = false;
    await page.evaluate(`void failLate("asks", ${status})`);
    await save(page);
    await expect(hidden(page)).resolves.toBe(true);
    await page.evaluate(
      "globalThis.seen = []; new MutationObserver(() => { seen.push(document.body.innerText); }).observe(document.body, { childList: true, subtree: true, characterData: true });",
    );
    await page.waitForFunction("globalThis.hasEnded");
    await Bun.sleep(300);
    await expect(hidden(page)).resolves.toBe(true);
    const seen = await page.evaluate<string[]>("seen");
    expect(seen.join(" ")).not.toContain("Anna");
    await expect(page.evaluate("queued")).resolves.toBe("unauthenticated");
    now.isSignedIn = true;
    await page.evaluate('client.setQueryData(["asks"], "by hand")');
    await page.getByText("by hand").waitFor();
  }
  expect(asked).not.toContain("/api/queued");
});
