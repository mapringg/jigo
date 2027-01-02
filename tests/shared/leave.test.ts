import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { LaunchOptions, Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { NEVER_KEPT } from "../../src/shared/never-kept.ts";
import { KEEPS_PAGES } from "../../tools/browser/kept-pages.ts";
import { tree } from "../tree.ts";
import { linkModules } from "./linked-modules.ts";
import { noteReturns, picturesDuring } from "./pictures.ts";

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

test("a person whose session ended is sent to the sign-in page, also when the browser refuses storage or has no room", async () => {
  expect.hasAssertions();
  const { now, open } = await start();
  for (const refused of ["", "storage", "room"]) {
    now.isSignedIn = true;
    const page = await open([refused]);
    await showNotes(page);
    now.isSignedIn = false;
    await save(page);
    await page.getByText("the sign-in form").waitFor();
    const first = await open([refused]);
    await first.goto("/notes").catch(() => undefined);
    await first.getByText("the sign-in form").waitFor();
  }
  const page = await open(["storage", "cookies"]);
  now.isSignedIn = true;
  await showNotes(page);
  now.isSignedIn = false;
  await save(page);
  await expect(hidden(page)).resolves.toBe(true);
  expect(new URL(page.url()).pathname).toBe("/notes");
});

async function goRound(signIn: SignIn) {
  const { now, loads, open } = await start();
  Object.assign(now, { isSignedIn: false, signIn });
  const times: number[] = [];
  for (const refused of [[], ["storage"], ["room"], ["storage", "cookies"]]) {
    loads.length = 0;
    const page = await open(refused);
    await page.goto("/notes").catch(() => undefined);
    await hidden(page);
    await Bun.sleep(300);
    await hidden(page);
    times.push(loads.filter((each) => each === "/signin").length);
  }
  return times;
}

test("a sign-in that sends everybody back ends after three times, whatever the browser refuses", async () => {
  expect.hasAssertions();
  const times = await Promise.all([goRound("returns"), goRound("far")]);
  expect(times).toStrictEqual([
    [3, 3, 3, 0],
    [3, 3, 3, 0],
  ]);
});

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

test("a sign-in address without a page does not keep old data on the screen", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  const page = await open();
  await page.clock.install();
  await showNotes(page);
  Object.assign(now, { isSignedIn: false, signIn: "nothing" });
  await save(page);
  await expect.poll(() => loads.at(-1), { timeout: 5000 }).toBe("/signin");
  await page.clock.fastForward(11_000);
  await expect(hidden(page)).resolves.toBe(true);
  now.signIn = "form";
  await save(page);
  await page.getByText("the sign-in form").waitFor();
});

test("after three leaves in five minutes, a 401 hides what was on the screen, until the person is signed in", async () => {
  expect.hasAssertions();
  const { now, open } = await start();
  const page = await open();
  await page.clock.install();
  for (const isLast of [false, false, false, true]) {
    now.isSignedIn = true;
    await showNotes(page);
    now.isSignedIn = false;
    await save(page);
    await page.getByText(isLast ? "Try again" : "the sign-in form").waitFor();
    await page.clock.fastForward(isLast ? 0 : 70_000);
  }
  await expect(isShown(page)).resolves.toBe(false);
  now.isSignedIn = true;
  await page.getByText("Try again").click();
  await page.getByText(NOTE).waitFor();
});

test("the Back button skips a page that showed nothing", async () => {
  expect.hasAssertions();
  const { now, open } = await start();
  now.isSignedIn = false;
  const page = await open();
  await page.goto("/start");
  await page.goto("/notes").catch(() => undefined);
  await page.getByText("the sign-in form").waitFor();
  await page.goBack();
  expect(new URL(page.url()).pathname).toBe("/start");
});

test("a forget that deletes the count or the cache changes nothing, and a sign-in address that never comes hides the data", async () => {
  expect.hasAssertions();
  const { now, loads, asked, open } = await start();
  for (const back of ["forgetsAll", "clears", "clearsPages", "clearsNested"]) {
    const page = await open();
    Object.assign(now, { isSignedIn: false, signIn: "returns" });
    now.back = `/notes?way=${back}`;
    loads.length = 0;
    await page.goto(now.back).catch(() => undefined);
    await hidden(page);
    await Bun.sleep(300);
    await hidden(page);
    expect(loads.filter((each) => each === "/signin")).toHaveLength(3);
    asked.length = 0;
    await Bun.sleep(500);
    expect(asked).toStrictEqual([]);
    await page.close();
  }
  for (const way of ["clears", "neverSays"]) {
    const other = await open();
    await other.clock.install();
    Object.assign(now, { isSignedIn: true, signIn: "nothing" });
    await showNotes(other, way);
    now.isSignedIn = false;
    await save(other);
    await Bun.sleep(300);
    await other.clock.fastForward(11_000);
    await expect(hidden(other)).resolves.toBe(true);
  }
});

test("a list that still shows its last page while the next one loads, or never loads, is hidden too", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  for (const times of [1, 2]) {
    const page = await open();
    await page.clock.install();
    await showNotes(page, "pages");
    await expect
      .poll(async () => page.getByText(NOTE).count(), { timeout: 5000 })
      .toBe(2);
    for (let time = 0; time < times; time += 1) {
      await page.getByText("Next").click();
    }
    await page.clock.fastForward(100);
    await expect(page.getByText(NOTE).count()).resolves.toBe(2);
    Object.assign(now, { isSignedIn: false, signIn: "nothing" });
    await save(page);
    await expect.poll(() => loads.at(-1), { timeout: 5000 }).toBe("/signin");
    await Bun.sleep(300);
    await page.clock.fastForward(11_000);
    await expect(hidden(page)).resolves.toBe(true);
    now.isSignedIn = true;
    await page.evaluate("void client.resetQueries()");
    await page.getByText("nothing").waitFor();
    await expect(isShown(page)).resolves.toBe(false);
  }
});

test("an answer that comes late and a 401 on the sign-in page show no old data", async () => {
  expect.hasAssertions();
  const { now, open } = await start();
  const late = await open(["storage", "cookies"]);
  await showNotes(late, "late");
  now.isSignedIn = false;
  await save(late);
  await late.getByText("Try again").first().waitFor();
  await Bun.sleep(1700);
  await expect(late.getByText("Try again").count()).resolves.toBe(2);
  await expect(late.getByText("Anna's").count()).resolves.toBe(0);
  now.isSignedIn = true;
  const signIn = await open();
  await showNotes(signIn, "isSignIn");
  await signIn.evaluate('void client.setQueryData(["left"], "old")');
  now.isSignedIn = false;
  await save(signIn);
  await expect
    .poll(
      async () => signIn.evaluate('client.getQueryData(["left"]) ?? "gone"'),
      { timeout: 5000 },
    )
    .toBe("gone");
  await expect(isShown(signIn)).resolves.toBe(true);
});

test("no picture shows the last person's data, text or running save when Back shows a page from memory", async () => {
  expect.hasAssertions();
  const { now, asked, open } = await start(KEEPS_PAGES);
  const page = await open();
  await noteReturns(page);
  await showNotes(page, "painted");
  const before = await picturesDuring(page, async () =>
    page.getByText("Type").click(),
  );
  expect(before).toContain(true);
  await page.evaluate('saveLater(); void failLate("notes", 500)');
  now.isSignedIn = false;
  await save(page);
  await page.getByText("the sign-in form").waitFor();
  Object.assign(now, { isSignedIn: true, note: "Bert's note", readMs: 300 });
  const after = await picturesDuring(page, async () => {
    await page.evaluate("void setTimeout(() => history.back(), 50)");
    await page.getByRole("status").getByText("Bert's note").waitFor();
  });
  expect(after.length).toBeGreaterThan(1);
  expect(after).not.toContain(true);
  await expect(
    page.evaluate('sessionStorage.getItem("returns")'),
  ).resolves.toContain("/notes true");
  await expect(page.locator("#typed").textContent()).resolves.toBe("");
  expect(asked).not.toContain("/api/queued");
});

test("a save on a timer, the second step of a save and a plain request are never sent when Back shows a page from memory, also when the new load takes long", async () => {
  expect.hasAssertions();
  const { now, asked, open } = await start(KEEPS_PAGES);
  const page = await open();
  await noteReturns(page);
  await showNotes(page);
  now.isSignedIn = false;
  await page.evaluate("saveLater(); saveInSteps()");
  await save(page);
  await page.getByText("the sign-in form").waitFor();
  Object.assign(now, { isSignedIn: true, note: "Bert's note", loadMs: 2500 });
  await page.evaluate("void setTimeout(() => history.back(), 50)");
  await page.getByText("Bert's note").waitFor();
  await expect(
    page.evaluate('sessionStorage.getItem("returns")'),
  ).resolves.toContain("/notes true");
  for (const late of ["autosave", "secondStep", "plainLater"]) {
    expect(asked).not.toContain(`/api/${late}`);
  }
});

const ONLY_LEAVES = `
  import { queryClientWith } from "#/lib/query-client.ts";
  import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
  leaveWhenSignedOut(queryClientWith(), { person: null, signInAddress: () => "/signin" });`;

test("the browser never brings a no-store page back from memory that was left by a link, although no other cookie changes", async () => {
  expect.hasAssertions();
  const code = await script(ONLY_LEAVES);
  const returns: string[] = [];
  const web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const { pathname } = new URL(request.url);
      if (pathname === "/shown") {
        returns.push(await request.text());
        return new Response();
      }
      if (pathname === "/app.js") {
        return new Response(code, {
          headers: { "content-type": "text/javascript" },
        });
      }
      if (pathname === "/favicon.ico") {
        return new Response(null, { status: 404 });
      }
      const app =
        pathname === "/ours"
          ? '<script type="module" src="/app.js"></script>'
          : "";
      return new Response(
        `<body>${pathname}<script>addEventListener("pageshow", ({ persisted }) => { void fetch("/shown", { method: "POST", body: location.pathname + " " + persisted }); });</script>${app}`,
        { headers: { ...HTML, "cache-control": "private, no-store" } },
      );
    },
  });
  const browser = await chromium.launch(KEEPS_PAGES);
  onTestFinished(async () => {
    await browser.close();
    await web.stop(true);
  });
  for (const address of ["/plain", "/ours"]) {
    const page = await browser.newPage();
    await page.goto(web.url.origin + address);
    await page.waitForTimeout(300);
    await page.goto(`${web.url.origin}/next`);
    await page.waitForTimeout(300);
    await expect(page.evaluate("document.cookie")).resolves.toBe("");
    await page.evaluate("void setTimeout(() => history.back(), 20)");
    await expect
      .poll(() => returns.filter((each) => each.startsWith(address)).length, {
        timeout: 5000,
      })
      .toBe(2);
  }
  expect(returns.filter((each) => !each.startsWith("/next"))).toStrictEqual([
    "/plain false",
    "/plain true",
    "/ours false",
    "/ours false",
  ]);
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

test("two saves that wait when the session ends don't repeat requests", async () => {
  expect.hasAssertions();
  const { now, asked, open } = await start();
  const page = await open(["storage", "cookies"]);
  await showNotes(page, "asks");
  await expect
    .poll(async () => page.getByText(NOTE).count(), { timeout: 5000 })
    .toBe(2);
  now.isSignedIn = false;
  asked.length = 0;
  await page.evaluate("saveTwice()");
  await expect(hidden(page)).resolves.toBe(true);
  await Bun.sleep(2000);
  expect(asked.length).toBeLessThan(10);
});

test("a 401 outside the query client leaves in the same way, and says when the page stays", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  const page = await open();
  await showNotes(page);
  await expect(page.evaluate("early")).resolves.toContain("leaveWhenSignedOut");
  loads.length = 0;
  for (const _time of [1, 2, 3]) {
    await page.evaluate("report(); report()");
    await page.getByText("the sign-in form").waitFor();
    await showNotes(page);
  }
  expect(loads.filter((each) => each === "/signin")).toHaveLength(3);
  await page.evaluate("report()");
  await page.waitForFunction('end === "stays"');
  await expect(hidden(page)).resolves.toBe(true);
  expect(loads.filter((each) => each === "/signin")).toHaveLength(3);
  const stuck = await open();
  await stuck.clock.install();
  await showNotes(stuck);
  now.signIn = "nothing";
  await stuck.evaluate("report()");
  await expect.poll(() => loads.at(-1), { timeout: 5000 }).toBe("/signin");
  await Bun.sleep(300);
  await expect(stuck.evaluate("end")).resolves.toBe("none yet");
  await stuck.evaluate("report()");
  await stuck.clock.fastForward(11_000);
  await stuck.waitForFunction('end === "stays"');
  await expect(hidden(stuck)).resolves.toBe(true);
  const signIn = await open();
  await showNotes(signIn, "isSignIn");
  await signIn.evaluate("report()");
  await signIn.waitForFunction('end === "stays"');
  await expect(isShown(signIn)).resolves.toBe(true);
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

test("no question of the app holds a person whose session has ended, and every other leave still asks", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  const { page, asked } = await openAsking(open, "stay");
  await page.clock.install();
  await showNotes(page);
  await page.getByRole("status").click();
  const leaveByLink = async () => {
    const before = asked.length;
    await page.evaluate('location.assign("/other")');
    await expect.poll(() => asked.length, { timeout: 5000 }).toBe(before + 1);
  };
  await leaveByLink();
  const browser = await page.context().newCDPSession(page);
  const ends = [
    ["an empty answer", "nothing", ["/signin"]],
    ["the Stop button", "never", ["/signin"]],
    ["an empty answer again", "nothing", ["/signin"]],
    ["refused after three times", "form", []],
  ] as const;
  for (const [end, signIn, sentTo] of ends) {
    now.signIn = signIn;
    loads.length = 0;
    const before = asked.length;
    await page.evaluate("report()");
    await expect
      .poll(() => loads, { message: end, timeout: 5000 })
      .toStrictEqual(sentTo);
    if (end === "the Stop button") {
      await browser.send("Page.stopLoading");
      await page.clock.runFor(100);
    } else {
      await page.clock.fastForward(11_000);
    }
    await page.waitForFunction('end === "stays"');
    expect(asked).toHaveLength(before);
    await leaveByLink();
  }
  now.signIn = "form";
  await page.evaluate("sessionStorage.clear(); report()");
  await page.getByText("the sign-in form").waitFor();
  expect(asked).toHaveLength(5);
});

test("a question of the app is asked again when the sign-in page took longer than ten seconds", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  const { page, asked } = await openAsking(open, "stay");
  await showNotes(page);
  await page.getByRole("status").click();
  now.signIn = "never";
  const leftAt = Date.now();
  await page.evaluate(
    'report(); setInterval(() => { if (end === "stays") { end = "leaves"; location.assign("/other"); } }, 50)',
  );
  await expect
    .poll(() => asked, { timeout: 12_000 })
    .toStrictEqual(["beforeunload"]);
  expect(Date.now() - leftAt).toBeGreaterThan(9000);
  expect(loads).toContain("/signin");
});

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

test("a leave outlasts a new address, never says that a page from memory stays, and never blocks the next one", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  for (const change of [
    'history.pushState(null, "", "/notes?more")',
    'history.replaceState(null, "", "/notes?more")',
    'location.hash = "more"',
  ]) {
    now.signIn = "slow";
    loads.length = 0;
    const page = await open();
    await showNotes(page);
    await page.evaluate(
      `report(); setTimeout(() => { ${change}; }, 300); setTimeout(() => { sessionStorage.setItem("during", [end, document.body.textContent.includes("${NOTE}"), location.href.includes("more")].join()); }, 900);`,
    );
    await page.getByText("the sign-in form").waitFor();
    await expect(
      page.evaluate('sessionStorage.getItem("during")'),
    ).resolves.toBe("none yet,true,true");
    expect(loads.filter((each) => each === "/signin")).toHaveLength(1);
  }
  now.signIn = "form";
  const back = await open();
  await showNotes(back, "saysLate");
  now.loadMs = 700;
  loads.length = 0;
  await back.evaluate(
    'report(); setInterval(() => { if (end === "stays") sessionStorage.setItem("told", "stays"); }, 1); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))',
  );
  await back.waitForFunction("!globalThis.end");
  await back.getByRole("status").getByText(NOTE).waitFor();
  await Bun.sleep(900);
  expect(loads).toStrictEqual(["/notes"]);
  await expect(
    back.evaluate('sessionStorage.getItem("told")'),
  ).resolves.toBeNull();
  now.loadMs = 0;
});
