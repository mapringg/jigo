import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { LaunchOptions, Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { NEVER_KEPT } from "../../src/shared/never-kept.ts";
import { KEEPS_PAGES } from "../../tools/browser/kept-pages.ts";
import { tree } from "../tree.ts";
import { linkModules } from "./linked-modules.ts";
import { noteReturns } from "./pictures.ts";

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
  leaveWhenSignedOut(client, { person: null, signInAddress: () => way === "isSignIn" ? "/notes" : "/signin" });
  class Boundary extends Component {
    state = { hasFailed: false };
    static getDerivedStateFromError() { return { hasFailed: true }; }
    render() {
      const retry = () => { this.props.reset(); this.setState({ hasFailed: false }); };
      return this.state.hasFailed ? <button onClick={retry}>Try again</button> : this.props.children;
    }
  }
  const Notes = () => <p role="status">{useRead({ queryKey: ["notes"], queryFn: () => ask("GET") })}</p>;
  const Asks = () => {
    const { data, error } = useQuery({ queryKey: ["asks"], queryFn: () => ask("GET") });
    return <p>{error ? "failed" : data}</p>;
  };
  const Save = () => { const { mutate } = useMutation({ mutationFn: () => ask("POST") }); return <button onClick={() => mutate()}>Save</button>; };
  createRoot(document.getElementById("app")).render(
    <QueryClientProvider client={client}>
      <Save />
      {way?.startsWith("asks") && <Asks />}
      {way === "asksTwice" && <Asks />}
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

type SignIn = "form" | "never" | "nothing";

async function start(options: LaunchOptions = {}) {
  const code = await script();
  const now = {
    isSignedIn: true,
    note: "Anna's note",
    signIn: "form" as SignIn,
  };
  const loads: string[] = [];
  const asked: string[] = [];
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    fetch: async ({ url }) => {
      const { pathname } = new URL(url);
      if (pathname === "/app.js") {
        return new Response(code, {
          headers: { "content-type": "text/javascript" },
        });
      }
      if (pathname.startsWith("/api/")) {
        asked.push(pathname);
        return new Response(now.note, {
          status: now.isSignedIn ? 200 : 401,
        });
      }
      loads.push(pathname);
      if (pathname !== "/signin") {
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
      if (now.signIn === "nothing") {
        return new Response(null, { status: 204 });
      }
      return new Response("<body>the sign-in form</body>", { headers: HTML });
    },
  });
  const browser = await chromium.launch(options);
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  const open = async (refused: readonly string[] = []) => {
    const context = await browser.newContext({ baseURL: web.url.origin });
    context.setDefaultTimeout(5000);
    await context.addInitScript(`
      const refuse = () => { throw new DOMException("no", "SecurityError"); };
      if (${refused.includes("storage")}) Object.defineProperty(globalThis, "sessionStorage", { get: refuse });
      if (${refused.includes("cookies")}) Object.defineProperty(Document.prototype, "cookie", { get: () => "", set: () => {} });`);
    return context.newPage();
  };
  return { now, loads, asked, open };
}

const NOTE = "Anna's note";
const visible = (page: Page) => page.getByText(NOTE).filter({ visible: true });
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

const ASKS_BEFORE_LEAVING = `
  const ask = (event) => { event.preventDefault(); sessionStorage.setItem("askers", (sessionStorage.getItem("askers") ?? "") + "x"); };
  addEventListener("beforeunload", ask, { capture: true });
  addEventListener("beforeunload", ask);
  window.onbeforeunload = ask;`;

async function openAsking(open: () => Promise<Page>, answer: "leave" | "stay") {
  const page = await open();
  const asked: string[] = [];
  page.on("dialog", (dialog) => {
    asked.push(dialog.type());
    void (answer === "leave" ? dialog.accept() : dialog.dismiss());
  });
  await noteReturns(page);
  await page.addInitScript(
    `if (location.pathname === "/notes") { ${NEVER_KEPT}; ${ASKS_BEFORE_LEAVING} }`,
  );
  return { page, asked };
}

test("a page that comes back from memory is hidden from the first moment, and no question of the app holds it", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start(KEEPS_PAGES);
  const { page, asked } = await openAsking(open, "leave");
  await page.addInitScript(
    'addEventListener("pageshow", ({ persisted }) => { if (persisted) { const kept = document.querySelector("[role=status]"); sessionStorage.setItem("kept", kept.textContent + " " + getComputedStyle(kept).visibility); } });',
  );
  await showNotes(page);
  await page.getByRole("status").click();
  await page.evaluate('location.assign("/other")');
  await page.getByText("another page").waitFor();
  expect(asked).toHaveLength(1);
  now.note = "Bert's note";
  await page.evaluate("void setTimeout(() => history.back(), 50)");
  await page.getByText("Bert's note").waitFor();
  await expect(
    page.evaluate('sessionStorage.getItem("returns")'),
  ).resolves.toContain("/notes true");
  expect(loads.filter((each) => each === "/notes")).toHaveLength(2);
  await expect(page.evaluate('sessionStorage.getItem("kept")')).resolves.toBe(
    `${NOTE} hidden`,
  );
  await expect(page.evaluate('sessionStorage.getItem("askers")')).resolves.toBe(
    "xxx",
  );
  expect(asked).toHaveLength(1);
});

const throwAt = (type: string) =>
  `globalThis.stop = client.getQueryCache().subscribe((event) => { if (event.type === "${type}") throw new Error("a listener of the app"); }); report()`;
const dataLeft =
  "client.getQueryCache().getAll().filter(({ state }) => state.data !== undefined).length";

test("a listener of the app that throws never keeps old data on the screen, and nobody waits forever", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  const stayWith = async (
    way: string,
    type: string,
    refused: readonly string[] = [],
  ) => {
    now.signIn = "nothing";
    loads.length = 0;
    const page = await open(refused);
    await page.clock.install();
    await showNotes(page, way);
    await page.getByRole("paragraph").getByText(NOTE).first().waitFor();
    await page.evaluate('void client.setQueryData(["left"], "old")');
    await page.evaluate(throwAt(type));
    await expect
      .poll(() => loads.includes("/signin"), { timeout: 5000 })
      .toBe(refused.length === 0);
    await page.clock.fastForward(11_000);
    await page.waitForFunction('end === "stays"');
    await page.clock.runFor(1000);
    await expect(page.evaluate(dataLeft)).resolves.toBe(0);
    await expect(
      page.evaluate('client.getQueryState(["left"]) === undefined'),
    ).resolves.toBe(true);
    return page;
  };
  const told = await stayWith("asks", "updated");
  const removed = await stayWith("asks", "removed");
  for (const page of [told, removed]) {
    await page.getByText("failed").waitFor();
    await expect(isShown(page)).resolves.toBe(false);
  }
  const untold = [
    await stayWith("asksTwice", "observerResultsUpdated"),
    await stayWith("asksTwice", "observerResultsUpdated", [
      "storage",
      "cookies",
    ]),
  ];
  for (const page of untold) {
    await expect(isShown(page)).resolves.toBe(true);
    await expect(visible(page).count()).resolves.toBe(0);
  }
  const atSignIn = await open();
  await showNotes(atSignIn, "isSignIn");
  await atSignIn.evaluate('void client.setQueryData(["left"], "old")');
  await atSignIn.evaluate(throwAt("removed"));
  await atSignIn.waitForFunction('end === "stays"');
  now.signIn = "form";
  for (const page of [told, removed, ...untold.slice(0, 1)]) {
    await page.evaluate("stop(); report()");
    await page.getByText("the sign-in form").waitFor();
  }
});
