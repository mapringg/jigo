import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { tree } from "./tree.ts";

const JIGO = path.join(import.meta.dirname, "..");
const SHARED = path.join(JIGO, "src/shared");
const HTML = { "content-type": "text/html" };

const APP = `
  import { keepPreviousData, MutationObserver as Saver, QueryClientProvider, QueryErrorResetBoundary, useMutation, useQuery } from "@tanstack/react-query";
  import { Component, Suspense, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { queryClientWith } from "#/lib/query-client.ts";
  import { useRead } from "#/lib/reads.ts";
  import { RequestError } from "#/lib/request-error.ts";
  import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
  const way = new URLSearchParams(location.search).get("way");
  const ask = async (method) => {
    const answer = await fetch("/api/notes", { method });
    if (!answer.ok) throw new RequestError({ status: answer.status });
    return answer.text();
  };
  const client = queryClientWith();
  globalThis.client = client;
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
  leaveWhenSignedOut(client, { forget, signInAddress: () => way === "neverSays" ? new Promise(() => {}) : way === "isSignIn" ? "/notes" : "/signin" });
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
  const Save = () => { const { mutate } = useMutation({ mutationFn: () => ask("POST") }); return <button onClick={() => mutate()}>Save</button>; };
  createRoot(document.getElementById("app")).render(
    <QueryClientProvider client={client}>
      <Save />
      {way?.toLowerCase().endsWith("pages") && <Pages />}
      {way === "asks" && <Asks />}
      {way === "late" && <Boundary reset={() => {}}><Suspense fallback="late"><Late /></Suspense></Boundary>}
      <QueryErrorResetBoundary>{({ reset }) => <Boundary reset={reset}><Suspense fallback="waiting"><Notes /></Suspense></Boundary>}</QueryErrorResetBoundary>
    </QueryClientProvider>,
  );`;

async function script() {
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }',
    "app.tsx": APP,
    ...Object.fromEntries(
      readdirSync(SHARED).map((name) => [
        `lib/${name}`,
        readFileSync(path.join(SHARED, name), "utf8"),
      ]),
    ),
  });
  symlinkSync(path.join(JIGO, "node_modules"), path.join(cwd, "node_modules"));
  const built = await Bun.build({
    entrypoints: [path.join(cwd, "app.tsx")],
    target: "browser",
    define: { "process.env.NODE_ENV": '"production"' },
  });
  return built.outputs[0]?.text() ?? "";
}

type SignIn = "form" | "never" | "nothing" | "returns" | "far";

async function start() {
  const code = await script();
  const now = {
    isSignedIn: true,
    note: "Anna's note",
    signIn: "form" as SignIn,
    back: "/notes",
    readMs: 0,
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
      if (pathname.startsWith("/api/")) {
        asked.push(pathname);
        await Bun.sleep(now.readMs);
        return new Response(now.note, {
          status: statusNow(),
        });
      }
      loads.push(pathname);
      if (pathname !== "/signin") {
        const body =
          pathname === "/notes"
            ? '<div id="app"></div><script type="module" src="/app.js"></script>'
            : "another page";
        return new Response(`<body>${body}</body>`, { headers: HTML });
      }
      if (now.signIn === "never") {
        await Bun.sleep(60_000);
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
  const browser = await chromium.launch();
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
  await expect.poll(() => loads.at(-1)).toBe("/signin");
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
  await expect.poll(() => loads.at(-1)).toBe("/signin");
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

test("the Back button skips a page that showed nothing, and a page from memory asks for its data again", async () => {
  expect.hasAssertions();
  const { now, loads, open } = await start();
  now.isSignedIn = false;
  const page = await open();
  await page.goto("/start");
  await page.goto("/notes").catch(() => undefined);
  await page.getByText("the sign-in form").waitFor();
  await page.goBack();
  expect(new URL(page.url()).pathname).toBe("/start");
  now.isSignedIn = true;
  await showNotes(page);
  Object.assign(now, { isSignedIn: false, signIn: "nothing" });
  await save(page);
  await expect.poll(() => loads.at(-1)).toBe("/signin");
  Object.assign(now, { isSignedIn: true, note: "Bert's note" });
  await page.evaluate(
    'globalThis.seen = []; new MutationObserver(() => { seen.push(document.body.innerText); }).observe(document.body, { childList: true, subtree: true, characterData: true }); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));',
  );
  await page.getByText("Bert's note").waitFor();
  const seen = await page.evaluate<string[]>("seen");
  expect(seen[0]).toContain("waiting");
  expect(seen.join(" ")).not.toContain("Anna");
});

test("a page from memory goes back to its place on the screen, unless the person has already moved or opened another page", async () => {
  expect.hasAssertions();
  const { now, open } = await start();
  const page = await open();
  await showNotes(page, "tall");
  now.readMs = 200;
  const comeBack = async (then: string) => {
    await page.evaluate("scrollTo(0, 1500)");
    await page.evaluate(
      `globalThis.places = []; addEventListener("scroll", () => places.push(scrollY)); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); ${then}`,
    );
    await expect
      .poll(async () => page.evaluate<number[]>("places"))
      .toContain(0);
    await page.getByText(NOTE).waitFor();
    await Bun.sleep(500);
    return page.evaluate<number>("scrollY");
  };
  await expect(comeBack("")).resolves.toBe(1500);
  await expect(comeBack('dispatchEvent(new Event("wheel"))')).resolves.toBe(0);
  await expect(comeBack('history.pushState(null, "", "/other")')).resolves.toBe(
    0,
  );
  now.readMs = 0;
  const atTop = await open();
  await showNotes(atTop, "late");
  await atTop.getByText("Anna's late note").waitFor();
  await atTop.evaluate(
    'dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))',
  );
  await atTop.getByText("waiting").waitFor();
  await atTop.getByText(NOTE).waitFor();
  await atTop.evaluate("scrollTo(0, 1500)");
  await atTop.getByText("Anna's late note").waitFor();
  await Bun.sleep(300);
  await expect(atTop.evaluate("scrollY")).resolves.toBeGreaterThan(1499);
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
    await expect.poll(async () => page.getByText(NOTE).count()).toBe(2);
    for (let time = 0; time < times; time += 1) {
      await page.getByText("Next").click();
    }
    await page.clock.fastForward(100);
    await expect(page.getByText(NOTE).count()).resolves.toBe(2);
    Object.assign(now, { isSignedIn: false, signIn: "nothing" });
    await save(page);
    await expect.poll(() => loads.at(-1)).toBe("/signin");
    await Bun.sleep(300);
    await page.clock.fastForward(11_000);
    await expect(hidden(page)).resolves.toBe(true);
    now.isSignedIn = true;
    await page.evaluate("void client.resetQueries()");
    await page.getByText("nothing").waitFor();
    await expect(isShown(page)).resolves.toBe(false);
  }
});

test("an answer that comes late, a page from memory and a 401 on the sign-in page show no old data", async () => {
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
    .poll(async () =>
      signIn.evaluate('client.getQueryData(["left"]) ?? "gone"'),
    )
    .toBe("gone");
  await expect(isShown(signIn)).resolves.toBe(true);
  now.isSignedIn = true;
  const kept = await open();
  await showNotes(kept);
  now.isSignedIn = false;
  await kept.evaluate(
    'void dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))',
  );
  await kept.getByText("the sign-in form").waitFor();
});

test("the screen never shows the last person's data after a return from memory, whatever an old save writes", async () => {
  expect.hasAssertions();
  const { now, loads, asked, open } = await start();
  const comeBack = async (status: number, reads: Partial<typeof now>) => {
    Object.assign(now, { note: NOTE, readMs: 0, isDown: false });
    const page = await open();
    await showNotes(page, "asks");
    await expect.poll(async () => page.getByText(NOTE).count()).toBe(2);
    await page.evaluate(`void failLate("asks", ${status})`);
    await page.getByText("and more").waitFor();
    Object.assign(now, { note: "Bert's note", ...reads });
    loads.length = 0;
    await page.evaluate(
      'globalThis.seen = []; const look = () => { seen.push(document.body.innerText); }; new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true }); dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })); drawAgain(); setTimeout(() => { const watch = () => { look(); requestAnimationFrame(watch); }; watch(); }, 100);',
    );
    await page.waitForFunction("globalThis.hasEnded", null, {
      timeout: 15_000,
    });
    await Bun.sleep(500);
    const seen = await page.evaluate<string[]>("seen");
    expect(seen.length).toBeGreaterThan(20);
    expect(seen.filter((each) => each.includes("Anna"))).toStrictEqual([]);
    expect(loads).toStrictEqual([]);
    await expect(page.evaluate("queued")).resolves.toBe("unauthenticated");
    expect(asked).not.toContain("/api/queued");
    return page;
  };
  for (const status of [200, 500, 401]) {
    const page = await comeBack(status, { readMs: 400 });
    await expect.poll(async () => page.getByText("Bert's").count()).toBe(2);
    await page.evaluate('client.setQueryData(["asks"], "by hand")');
    await page.getByText("by hand").waitFor();
  }
  const page = await comeBack(500, { isDown: true });
  await page.getByText("failed").waitFor();
});

test("an old save never brings hidden data back on a page that can't be left", async () => {
  expect.hasAssertions();
  const { now, open } = await start();
  for (const status of [200, 500]) {
    now.isSignedIn = true;
    const page = await open(["storage", "cookies"]);
    await showNotes(page, "asks");
    await expect.poll(async () => page.getByText(NOTE).count()).toBe(2);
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
  }
});

test("two saves that wait when the session ends don't repeat requests", async () => {
  expect.hasAssertions();
  const { now, asked, open } = await start();
  const page = await open(["storage", "cookies"]);
  await showNotes(page, "asks");
  await expect.poll(async () => page.getByText(NOTE).count()).toBe(2);
  now.isSignedIn = false;
  asked.length = 0;
  await page.evaluate("saveTwice()");
  await expect(hidden(page)).resolves.toBe(true);
  await Bun.sleep(2000);
  expect(asked.length).toBeLessThan(10);
});
