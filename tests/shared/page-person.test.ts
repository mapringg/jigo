import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { tree } from "../tree.ts";
import { linkModules } from "./linked-modules.ts";

const JIGO = path.join(import.meta.dirname, "../..");
const SHARED = path.join(JIGO, "src/shared");

const API = `
  import { Hono } from "hono";
  import { onError } from "#/lib/errors.ts";
  import { checkPerson, personCode } from "#/lib/person-check.ts";
  import { openDoor } from "#/lib/api-door.ts";
  import { NEVER_KEPT } from "#/lib/never-kept.ts";
  import { personMeta } from "#/lib/page-person.ts";
  const people = { anna: ["a1", "Anna"], again: ["a1", "Anna"], bert: ["b1", "Bert"] };
  const saved = [], asked = [], loads = [], forms = [];
  let isKept = false, isDown = false, isSilent = false, isForMembers = false;
  const redirect = Promise.withResolvers();
  const nameOf = (c) => /session=(\\w+)/.exec(c.req.header("cookie") ?? "")?.[1] ?? /^Bearer (\\w+)/.exec(c.req.header("authorization") ?? "")?.[1];
  const api = new Hono()
    .use(async (c, next) => {
      asked.push(c.req.method + " " + c.req.path);
      if (isSilent) await new Promise(() => {});
      if (isDown) return c.json({ error: { code: "unavailable", message: "Later" } }, 503);
      const person = people[nameOf(c)];
      if (!person) return c.json({ error: { code: "forbidden", message: "Sign in" } }, 401);
      checkPerson(c, "account", person[0]);
      c.set("who", person[1]);
      await next();
    })
    .get("/api/notes", (c) => new Response(c.var.who + "'s notes"))
    .get("/api/picture", (c) => new Response(c.var.who, { headers: { "content-type": "image/png", "cache-control": "private, max-age=600" } }))
    .post("/api/notes", async (c) => { saved.push([c.var.who, await c.req.text()]); return c.text("saved"); })
    .onError(onError);
  const inside = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: api.fetch });
  const door = openDoor({ apiUrl: () => String(inside.url), allowed: ["/api/notes", "/api/picture"], cookies: ["session"], headersToApi: ["authorization"] });
  const web = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname.startsWith("/api/")) return door(request);
    if (pathname === "/app.js") return new Response(Bun.file("app.js"));
    if (pathname === "/facts") return Response.json({ saved, asked, loads, forms });
    if (pathname === "/go") { await redirect.promise; return Response.redirect(new URL("/?search=a-name", request.url)); }
    if (pathname === "/redirect") { redirect.resolve(); return new Response(); }
    if (pathname === "/kept") { isKept = true; return new Response(); }
    if (pathname === "/down") { isDown = true; return new Response(); }
    if (pathname === "/silent") { isSilent = true; return new Response(); }
    if (pathname === "/person") { people[searchParams.get("key")] = searchParams.has("id") ? [searchParams.get("id"), "Anna"] : undefined; return new Response(); }
    const name = searchParams.get("as");
    if (pathname === "/signin" && !name) { forms.push(pathname); return new Response("<!doctype html><head><script>" + NEVER_KEPT + "</script></head><body>the sign-in form<div id=app></div><script type=module src=/app.js></script>", { headers: { "content-type": "text/html" } }); }
    if (pathname === "/signin") return new Response("the sign-in form", { headers: { "content-type": "text/html", ...(name && { "set-cookie": "session=" + name + "; path=/; HttpOnly" }) } });
    if (pathname !== "/") return new Response("", { status: 404 });
    loads.push(pathname);
    const person = people[/session=(\\w+)/.exec(request.headers.get("cookie") ?? "")?.[1]];
    isForMembers ||= searchParams.has("member") || searchParams.has("leads");
    if (!person && isForMembers && !searchParams.has("leads")) return Response.redirect(new URL("/signin?callbackUrl=" + (searchParams.has("member") ? "/patients/7" : "/"), request.url));
    if (searchParams.has("broken")) return new Response("<!doctype html><head><script>" + NEVER_KEPT + "</script></head><body>It broke", { status: 503, headers: { "content-type": "text/html" } });
    const meta = personMeta(person && loads.length > Number(searchParams.get("from")) + Number(searchParams.get("unread")) ? personCode("account", person[0]) : undefined);
    return new Response("<!doctype html><head>" + (searchParams.has("base") ? "<base href=http://localhost:9/>" : "") + meta.map(({ name, content }) => "<meta name=" + name + " content=" + content + ">").join("") + "<script>" + NEVER_KEPT + "</script></head><body>" + (person ? "<p>" + person[1] + "'s package</p>" : "") + "<div id=app></div><script type=module src=/app.js></script>", { headers: { "content-type": "text/html", "cache-control": isKept ? "private, max-age=600" : "private, no-store" } });
  } });
  console.log(web.url.origin);`;

const APP = `
  import { QueryClientProvider, useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query";
  import { Component, Suspense, useEffect, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { createApiFetch } from "#/lib/api-client.ts";
  import { isLoggedOut, personInPage, tellLoggedOut, wasLoadedForOtherPerson } from "#/lib/page-person.ts";
  import { queryClientWith } from "#/lib/query-client.ts";
  import { RequestError } from "#/lib/request-error.ts";
  import { leaveWhenSignedOut, reportSignedOut } from "#/lib/signed-out.ts";
  const client = queryClientWith();
  const startAgain = () => leaveWhenSignedOut(client, { signInAddress: async () => { if (globalThis.fails) throw new Error("no address"); const address = globalThis.signInAt ?? (isLoggedOut() ? "/signin?signed_out" : "/signin"); await new Promise((resolve) => setTimeout(resolve, globalThis.wait ?? 0)); return address; }, forget: () => { if (globalThis.clears) client.clear(); }, person: location.search === "?nobody" ? null : personInPage });
  const send = createApiFetch({ address: "" });
  const ask = async (init) => { const answer = await send("/api/notes", init); if (!answer.ok) throw new RequestError({ status: answer.status }); return answer.text(); };
  Object.assign(globalThis, { ask, client, isLoggedOut, reportSignedOut, send, startAgain, tellLoggedOut });
  startAgain();
  if (new URLSearchParams(location.search).has("leads") && !personInPage()) location.replace("/");
  const Notes = () => {
    const { data, error } = useQuery({ queryKey: ["notes"], queryFn: () => ask(), enabled: location.pathname === "/" && !new URLSearchParams(location.search).has("quiet") });
    const [text, setText] = useState("");
    const [isNew, setIsNew] = useState(false);
    const { mutate, data: answer } = useMutation({ mutationFn: () => ask({ method: "POST", body: text }) });
    useEffect(() => { if (wasLoadedForOtherPerson()) setIsNew(true); }, []);
    return <><p role="status">{data}{error?.code}</p>{isNew && <p>Someone else signed in</p>}<input value={text} onChange={({ target }) => setText(target.value)} /><button onClick={() => mutate()}>Save</button><p>{answer}</p></>;
  };
  const read = { queryKey: ["kept"], queryFn: () => ask() };
  const Shown = () => <p>{useSuspenseQuery(read).data}</p>;
  const isOld = ({ state }) => Date.now() - state.errorUpdatedAt > 2000;
  const Failed = () => <p>Failed: {useQuery({ ...read, retryOnMount: isOld }).error?.code}</p>;
  const Kept = () => {
    const { status } = useQuery({ ...read, enabled: false });
    return status === "error" ? <Failed /> : <Suspense key={status}><Shown /></Suspense>;
  };
  class Broken extends Component {
    state = {};
    static getDerivedStateFromError = (error) => ({ error });
    render() { return this.state.error ? <p>Broken: {this.state.error.code}</p> : this.props.children; }
  }
  const Slow = ({ name }) => <p>{useSuspenseQuery({ queryKey: ["slow", name], queryFn: async ({ signal }) => (await send("/api/" + name, { signal })).text() }).data}</p>;
  const Part = ({ name }) => <Broken><Suspense><Slow name={name} /></Suspense></Broken>;
  const page = new URLSearchParams(location.search).has("kept") ? <Kept /> : new URLSearchParams(location.search).has("slow") ? <><Part name="notes" /><Part name="picture" /></> : <Notes />;
  createRoot(document.getElementById("app")).render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);`;

type Facts = {
  saved: string[][];
  asked: string[];
  loads: string[];
  forms: string[];
};

async function start() {
  const cwd = tree({
    "package.json": '{ "type": "module", "imports": { "#/*": "./*" } }',
    "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }',
    "api.ts": API,
    "app.tsx": APP,
    "lib/error-codes.ts": readFileSync(
      path.join(JIGO, "tests/shared/example-lib/error-codes.ts"),
      "utf8",
    ),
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
    outdir: cwd,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  expect(built.success).toBe(true);
  const server = Bun.spawn([process.execPath, "api.ts"], {
    cwd,
    stdout: "pipe",
  });
  const reader = server.stdout.getReader();
  const { value } = await reader.read();
  const origin = new TextDecoder().decode(value).trim();
  const browser = await chromium.launch();
  onTestFinished(async () => {
    await browser.close();
    server.kill();
    await server.exited;
  });
  const context = await browser.newContext({ baseURL: origin });
  context.setDefaultTimeout(5000);
  const watcher = await context.newPage();
  await watcher.goto("/signin");
  const facts = async () =>
    watcher.evaluate<Facts>(
      'fetch("/facts", { credentials: "omit" }).then((answer) => answer.json())',
    );
  const signIn = async (name: string) => {
    const tab = await context.newPage();
    await tab.goto(`/signin?as=${name}`);
    return tab;
  };
  return { origin, context, facts, signIn };
}

async function open(tab: Page, name: string) {
  await tab.goto("/");
  await tab.getByText(`${name}'s notes`).waitFor();
  return tab;
}

const OTHER = "Someone else signed in";
const VISITED = "navigation.entries().map(({ url }) => url).join()";
const save = async (page: Page) => page.getByText("Save").click();
const typed = async (page: Page) => page.locator("input").inputValue();

test("a save from the tab of the last person is refused, and the tab opens as the next person with one sentence", async () => {
  expect.hasAssertions();
  const { context, facts, signIn } = await start();
  await context.addInitScript(
    "BroadcastChannel.prototype.postMessage = () => {}",
  );
  const first = await open(await signIn("anna"), "Anna");
  await first.locator("input").fill("Anna's note");
  await open(await signIn("bert"), "Bert");
  await expect(first.getByText("Anna's notes").count()).resolves.toBe(1);
  await save(first);
  await first.getByText("Bert's notes").waitFor();
  await first.getByText(OTHER).waitFor();
  await expect(typed(first)).resolves.toBe("");
  await expect(facts()).resolves.toMatchObject({ saved: [] });
  await first.locator("input").fill("Bert's note");
  await save(first);
  await first.getByText("saved").waitFor();
  await expect(facts()).resolves.toMatchObject({
    saved: [["Bert", "Bert's note"]],
  });
  await first.reload();
  await first.getByText("Bert's notes").waitFor();
  await expect(first.getByText(OTHER).count()).resolves.toBe(0);
});

test("a page that was drawn before the next person signed in, and reads or saves only after that, does nothing for them", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const reading = await signIn("anna");
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await reading.route(
    "**/app.js",
    async (route) => {
      await promise;
      await route.continue();
    },
    { times: 1 },
  );
  await reading.goto("/", { waitUntil: "commit" });
  await reading.locator("#app").waitFor({ state: "attached" });
  const saving = await signIn("anna");
  await saving.goto("/?quiet");
  await saving.locator("input").fill("Anna's secret");
  await signIn("bert");
  resolve(undefined);
  await reading.getByText(OTHER).waitFor();
  await reading.getByText("Bert's notes").waitFor();
  await save(saving);
  await saving.getByText(OTHER).waitFor();
  await expect(typed(saving)).resolves.toBe("");
  await expect(facts()).resolves.toMatchObject({ saved: [] });
  await saving.locator("input").fill("Bert's note");
  await save(saving);
  await saving.getByText("saved").waitFor();
  await expect(facts()).resolves.toMatchObject({
    saved: [["Bert", "Bert's note"]],
  });
});

test("after three leaves a page still saves nothing for the next person, and works again for its own", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await signIn("anna");
  await first.goto("/?quiet");
  await first.evaluate(
    'sessionStorage.setItem("left-signed-out-at", [Date.now(), Date.now(), Date.now()].join("."))',
  );
  const again =
    'ask({ method: "POST", body: "Anna\'s note" }).catch(({ code }) => code)';
  await signIn("bert");
  await expect(first.evaluate(again)).resolves.toBe("other_person");
  await expect(first.evaluate(again)).resolves.toBe("other_person");
  await expect(facts()).resolves.toMatchObject({ saved: [] });
  await signIn("anna");
  await expect(first.evaluate(again)).resolves.toBe("saved");
  await expect(facts()).resolves.toMatchObject({
    saved: [["Anna", "Anna's note"]],
  });
});

test("a page without a code is loaded anew at its first answer, also of a save, and shows and saves nothing before", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  for (const address of ["/?unread=1", "/?unread=1&quiet"]) {
    const page = await signIn("anna");
    const { loads } = await facts();
    await page.goto(`${address}&from=${loads.length}`);
    if (address.includes("quiet")) {
      await page.locator("input").fill("Anna's note");
      const loaded = page.waitForEvent("load");
      await save(page);
      await loaded;
    } else {
      await page.getByText("Anna's notes").waitFor();
    }
    await page.getByText(OTHER).waitFor();
    expect(page.url()).toContain(address);
    await expect(
      page.evaluate('ask({ method: "POST", body: "named" })'),
    ).resolves.toBe("saved");
    const after = await facts();
    expect(after.loads).toHaveLength(loads.length + 2);
  }
  await expect(facts()).resolves.toMatchObject({
    saved: [
      ["Anna", "named"],
      ["Anna", "named"],
    ],
  });
});

test("a page that never gets a code is loaded anew at most three times, and then says why and shows no data", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const page = await signIn("anna");
  await page.goto("/?unread=9&from=0");
  await page.getByText("other_person").waitFor();
  await Bun.sleep(300);
  await expect(page.getByText("notes").count()).resolves.toBe(0);
  const { saved, loads } = await facts();
  expect(saved).toStrictEqual([]);
  expect(loads).toHaveLength(4);
  await expect(
    page.evaluate("ask().catch(({ status }) => status)"),
  ).resolves.toBe(401);
  await page.goto("/?unread=9&from=0&kept");
  await page.getByText("Failed: other_person").waitFor();
  const { asked } = await facts();
  await Bun.sleep(300);
  await expect(facts()).resolves.toMatchObject({ asked });
});

test("a page without a code never shows the next person's data beside the text of the last one", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await signIn("anna");
  await first.goto("/?unread=1&from=0&quiet");
  await first.locator("input").fill("Anna's note");
  await open(await signIn("bert"), "Bert");
  await first.evaluate("void ask().catch(() => undefined)");
  await first.getByText(OTHER).waitFor();
  await expect(typed(first)).resolves.toBe("");
  await expect(
    first.evaluate('ask({ method: "POST", body: "Bert\'s" })'),
  ).resolves.toBe("saved");
  await expect(facts()).resolves.toMatchObject({ saved: [["Bert", "Bert's"]] });
});

test("an open tab follows the next person by itself, and no two tabs load each other in a circle", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const tabs = [
    await open(await signIn("anna"), "Anna"),
    await open(await signIn("anna"), "Anna"),
  ];
  const bert = await open(await signIn("bert"), "Bert");
  await bert.locator("input").fill("Bert's note");
  await Promise.all(
    tabs.map(async (tab) => tab.getByText("Bert's notes").waitFor()),
  );
  await open(await signIn("anna"), "Anna");
  await Promise.all(
    [...tabs, bert].map(async (tab) => tab.getByText("Anna's notes").waitFor()),
  );
  const { loads } = await facts();
  expect(loads).toHaveLength(4 + 2 + 3);
  await Bun.sleep(1000);
  await expect(facts()).resolves.toMatchObject({ loads });
});

test("a suspended read that still runs when the page gives up is stopped, shows why, and is never started again", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const page = await signIn("anna");
  const asked: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) {
      asked.push(pathname);
    }
  });
  const stopped: string[] = [];
  page.on("requestfailed", (request) => {
    stopped.push(new URL(request.url()).pathname);
  });
  await page.route("**/api/picture", () => undefined);
  await page.goto("/?unread=9&from=0&slow");
  await expect
    .poll(async () => page.getByText("Broken: other_person").count(), {
      timeout: 5000,
    })
    .toBe(2);
  await Bun.sleep(500);
  expect(asked.toSorted((one, two) => one.localeCompare(two))).toStrictEqual([
    ...Array.from({ length: 4 }, () => "/api/notes"),
    ...Array.from({ length: 4 }, () => "/api/picture"),
  ]);
  expect(stopped.filter((each) => each === "/api/picture")).toHaveLength(4);
});

test("back never leads to the address of the last person in a tab that shows it at the log-out", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const other = await signIn("anna");
  for (const tab of [last, other]) {
    await tab.goto("/?search=a-name");
    await tab.getByText("Anna's notes").waitFor();
  }
  await last.evaluate(
    'void fetch("/signin?as=nobody").then(tellLoggedOut).then(reportSignedOut)',
  );
  for (const tab of [last, other]) {
    await tab.waitForURL("**/signin?signed_out");
    await expect(tab.evaluate(VISITED)).resolves.not.toContain("a-name");
  }
});

test("a log-out, also from a page without a code, sends every other tab to the sign-in page at once, and each of them only once", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const tabs = [
    await open(await signIn("anna"), "Anna"),
    await open(await signIn("anna"), "Anna"),
    await open(await signIn("anna"), "Anna"),
  ];
  const last = await signIn("anna");
  await last.goto("/?unread=9&from=0&quiet");
  const { forms } = await facts();
  await last.evaluate('fetch("/signin?as=nobody").then(tellLoggedOut)');
  await last.waitForFunction(
    String.raw`Date.now() > Number(/logged-out-at=([\d.]+)/.exec(document.cookie)[1]) + 1`,
  );
  await last.goto("/signin");
  await Promise.all(
    tabs.map(async (tab) => tab.getByText("the sign-in form").waitFor()),
  );
  await Bun.sleep(1000);
  const after = await facts();
  expect(after.forms).toHaveLength(forms.length + 1 + tabs.length);
});

test.each(["/down", "/silent"])(
  "a log-out sends every other tab away without asking the API, also a tab without a list, while the API is %s",
  async (trouble) => {
    expect.hasAssertions();
    const { facts, signIn } = await start();
    const first = await open(await signIn("anna"), "Anna");
    const withoutList = await signIn("anna");
    await withoutList.goto("/?quiet");
    const last = await open(await signIn("anna"), "Anna");
    const { asked } = await facts();
    await last.evaluate(
      `fetch("${trouble}").then(() => fetch("/signin?as=nobody")).then(tellLoggedOut)`,
    );
    await first.getByText("the sign-in form").waitFor();
    await withoutList.getByText("the sign-in form").waitFor();
    await expect(facts()).resolves.toMatchObject({ asked });
  },
);

test("a tab that logs out does not hear itself, so after three log-outs an ended session still opens the sign-in page", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  const tab = await context.newPage();
  for (const _ of [1, 2, 3]) {
    await tab.goto("/signin?as=anna");
    await open(tab, "Anna");
    await tab.evaluate('fetch("/signin?as=nobody").then(tellLoggedOut)');
    await Bun.sleep(500);
    await expect(tab.getByText("Anna's notes").count()).resolves.toBe(1);
    await tab.goto("/signin");
  }
  await tab.goto("/signin?as=anna");
  await open(tab, "Anna");
  await signIn("nobody");
  await tab.evaluate("void client.invalidateQueries()");
  await tab.getByText("the sign-in form").waitFor();
});

test("log-outs never use up the three departures, neither in the tab that reports them nor in one that hears them", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  const [first, other] = [await context.newPage(), await context.newPage()];
  for (const _ of [1, 2, 3, 4]) {
    await first.goto("/signin?as=anna");
    await open(first, "Anna");
    await open(other, "Anna");
    await first.evaluate(
      'void fetch("/signin?as=nobody").then(tellLoggedOut).then(reportSignedOut)',
    );
    await first.getByText("the sign-in form").waitFor();
    await other.getByText("the sign-in form").waitFor();
  }
  await first.goto("/signin?as=anna");
  await open(first, "Anna");
  await signIn("nobody");
  await first.evaluate("void client.invalidateQueries()");
  await first.getByText("the sign-in form").waitFor();
});

test("an app can tell a log-out from a session that ran out, in the tab that logs out and in one that hears it", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  const [first, other] = [await context.newPage(), await context.newPage()];
  const places = async (script: string) => {
    await first.goto("/signin?as=anna");
    await open(first, "Anna");
    await open(other, "Anna");
    await first.evaluate(script);
    return Promise.all(
      [first, other].map(async (tab) => {
        await tab.getByText("the sign-in form").waitFor();
        return new URL(tab.url()).search;
      }),
    );
  };
  await expect(
    places(
      'void fetch("/signin?as=nobody").then(tellLoggedOut).then(reportSignedOut)',
    ),
  ).resolves.toStrictEqual(["?signed_out", "?signed_out"]);
  await first.goto("/signin?as=anna");
  await open(first, "Anna");
  await open(other, "Anna");
  await signIn("nobody");
  for (const tab of [first, other]) {
    await tab.evaluate("void client.invalidateQueries()");
    await tab.getByText("the sign-in form").waitFor();
    expect(new URL(tab.url()).search).toBe("");
  }
});

async function hold(tab: Page, address: string, pathname = "/") {
  const { promise, resolve } = Promise.withResolvers<undefined>();
  const asked = Promise.withResolvers<undefined>();
  await tab.route(
    (url) => url.pathname === pathname,
    async (route) => {
      const answer = await route.fetch();
      asked.resolve(undefined);
      await promise;
      await route.fulfill({ response: answer }).catch(() => undefined);
    },
    { times: 1 },
  );
  void tab.goto(address, { waitUntil: "commit" }).catch(() => undefined);
  await asked.promise;
  return () => resolve(undefined);
}

const LOG_OUT = 'fetch("/signin?as=nobody").then(tellLoggedOut)';
const noteSeen = `
  const look = () => {
    const part = document.querySelector("p");
    if (part && getComputedStyle(part).visibility === "visible") globalThis.seenAt = Date.now();
    setTimeout(look, 5);
  };
  look();
  addEventListener("pagehide", () => { if (globalThis.seenAt) localStorage.setItem("seen", seenAt); });`;
const SEEN_AFTER = String.raw`Number(localStorage.getItem("seen")) - Number(/logged-out-at=(\d+)/.exec(document.cookie)[1])`;

async function slowPage(tab: Page) {
  await tab.addInitScript(noteSeen);
  await tab.route(
    (url) => url.pathname === "/",
    async (route) => {
      await Bun.sleep(1000);
      await route.continue();
    },
  );
}

test("a tab whose HTML comes only after the log-out never draws the last person's data, also while the API is down, and loads once more", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await slowPage(loading);
  const release = await hold(loading, "/?quiet");
  const { loads } = await facts();
  await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
  release();
  const count = async () => facts().then((after) => after.loads.length);
  await expect.poll(count, { timeout: 5000 }).toBe(loads.length + 1);
  await loading.locator("input").waitFor();
  await Bun.sleep(500);
  await expect(loading.getByText("Anna").count()).resolves.toBe(0);
  await expect(
    loading.evaluate('localStorage.getItem("seen")'),
  ).resolves.toBeNull();
  await expect(count()).resolves.toBe(loads.length + 1);
});

test("a tab whose app has not started at the log-out takes the last person's data off the screen at once, also while the API is down", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await slowPage(loading);
  const release = await hold(loading, "/?quiet", "/app.js");
  const drawn = loading.getByText("Anna's package");
  await drawn.waitFor();
  const { loads } = await facts();
  await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
  await drawn.waitFor({ state: "detached" });
  release();
  await loading.locator("input").waitFor();
  await Bun.sleep(500);
  await expect(loading.getByText("Anna").count()).resolves.toBe(0);
  await expect(loading.evaluate(SEEN_AFTER)).resolves.toBeLessThan(500);
  const after = await facts();
  expect(after.loads).toHaveLength(loads.length + 1);
});

test.each([
  ["again", "Anna"],
  ["bert", "Bert"],
])(
  "a page of the sign-in of %s after a log-out shows at once and is never loaded anew, and an old page opens as that person",
  async (key, name) => {
    expect.hasAssertions();
    const { facts, signIn } = await start();
    const last = await open(await signIn("anna"), "Anna");
    const loading = await signIn("anna");
    const release = await hold(loading, "/");
    await last.evaluate(LOG_OUT);
    await last.close();
    const before = await facts();
    const next = await open(await signIn(key), name);
    await next.locator("input").fill("new text");
    const { loads } = await facts();
    expect(loads).toHaveLength(before.loads.length + 1);
    release();
    await loading.getByText(`${name}'s notes`).waitFor();
    await Bun.sleep(500);
    await expect(typed(next)).resolves.toBe("new text");
    const after = await facts();
    expect(after.loads).toHaveLength(loads.length + 1);
  },
);

test("a clock that was set back, or a page that reports a log-out before the app starts, never loads a page in circles", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await first.evaluate(LOG_OUT);
  await first.evaluate(
    'document.cookie = "logged-out-at=" + (Date.now() + 3_600_000) + "; path=/"',
  );
  const tab = await open(await signIn("anna"), "Anna");
  const { loads } = await facts();
  await tab.route(
    (url) => url.pathname === "/app.js",
    async (route) => {
      const answer = await route.fetch();
      const text = await answer.text();
      await route.fulfill({
        response: answer,
        body: text.replace(
          /startAgain\(\);/u,
          "tellLoggedOut(); startAgain();",
        ),
      });
    },
  );
  await open(tab, "Anna");
  await Bun.sleep(500);
  await expect(tab.evaluate("isLoggedOut()")).resolves.toBe(false);
  const after = await facts();
  expect(after.loads).toHaveLength(loads.length + 1);
});

const NO_STORAGE =
  'Object.defineProperty(globalThis, "sessionStorage", { get() { throw new DOMException("no", "SecurityError"); } })';

const refusing = (kind: string) =>
  kind === "cookies"
    ? 'Object.defineProperty(document, "cookie", { get() { throw new DOMException("no", "SecurityError"); }, set() { throw new DOMException("no", "SecurityError"); } })'
    : 'globalThis.BroadcastChannel = class { constructor() { throw new DOMException("no", "SecurityError"); } }';

test("a browser that refuses a script its cookies still tells every tab of a log-out", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  await context.addInitScript(refusing("cookies"));
  const first = await open(await signIn("anna"), "Anna");
  const last = await open(await signIn("anna"), "Anna");
  await last.evaluate(LOG_OUT);
  await first.getByText("the sign-in form").waitFor();
  await expect(last.evaluate("isLoggedOut()")).resolves.toBe(true);
});

test("a tab whose app has not started hears of a log-out also when the browser refuses a script its cookies", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  await context.addInitScript(refusing("cookies"));
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?quiet", "/app.js");
  const drawn = loading.getByText("Anna's package");
  await drawn.waitFor();
  await last.evaluate(LOG_OUT);
  await drawn.waitFor({ state: "detached" });
  release();
  await loading.locator("input").waitFor();
  await expect(loading.getByText("Anna").count()).resolves.toBe(0);
});

test("a log-out that replaces an earlier departure still hides what that one had already forgotten", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await signIn("anna");
  await first.goto("/?kept");
  const shown = first.getByText("Anna's notes");
  await shown.waitFor();
  const last = await open(await signIn("anna"), "Anna");
  const asked = { first: Promise.withResolvers<undefined>(), plain: false };
  await first.route(
    (url) => url.pathname === "/signin",
    async (route) => {
      if (route.request().url().endsWith("?signed_out")) {
        asked.plain = true;
        await route.fulfill({ status: 204 });
      } else {
        asked.first.resolve(undefined);
      }
    },
  );
  await signIn("nobody");
  await first.evaluate("globalThis.clears = true; void reportSignedOut()");
  await asked.first.promise;
  await last.evaluate("tellLoggedOut()");
  await expect.poll(() => asked.plain, { timeout: 5000 }).toBe(true);
  await Bun.sleep(11_000);
  await expect(shown.filter({ visible: true }).count()).resolves.toBe(0);
});

test("a page of the new sign-in is not loaded anew by a second message about the log-out before it", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  await last.evaluate(LOG_OUT);
  const next = await signIn("bert");
  const release = await hold(next, "/", "/app.js");
  await next.getByText("Bert's package").waitFor();
  const { loads } = await facts();
  await last.goto("/signin");
  await last.evaluate(
    String.raw`new BroadcastChannel("page-person").postMessage("logged out " + /logged-out-at=([\d.]+)/.exec(document.cookie)[1])`,
  );
  await Bun.sleep(500);
  release();
  await next.getByText("Bert's notes").waitFor();
  await expect(facts()).resolves.toMatchObject({ loads });
});

test("a tab whose app has not started hears of a second log-out also before it can read the new cookie", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  await last.evaluate(LOG_OUT);
  const loading = await signIn("bert");
  await loading.addInitScript(`
    const late = document.cookie;
    Object.defineProperty(document, "cookie", { get: () => late, set: () => undefined });`);
  const release = await hold(loading, "/?quiet", "/app.js");
  const drawn = loading.getByText("Bert's package");
  await drawn.waitFor();
  await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
  await drawn.waitFor({ state: "detached", timeout: 5000 });
  release();
  await loading.locator("input").waitFor();
  await expect(loading.getByText("Bert").count()).resolves.toBe(0);
});

test("a page that opens just after a log-out, before it can read the new cookie, looks once more and is loaded anew once", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await loading.addInitScript(`
    if (!sessionStorage.getItem("was late")) {
      sessionStorage.setItem("was late", "yes");
      const { get, set } = Object.getOwnPropertyDescriptor(Document.prototype, "cookie");
      const opened = performance.now();
      Object.defineProperty(document, "cookie", {
        get: () => (performance.now() - opened < 50 ? "" : get.call(document)),
        set: (value) => set.call(document, value),
      });
    }`);
  await loading.route("**/app.js", async () => undefined);
  const release = await hold(loading, "/?quiet");
  const { loads } = await facts();
  await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
  release();
  const count = async () => facts().then((after) => after.loads.length);
  await expect.poll(count, { timeout: 5000 }).toBe(loads.length + 1);
  await Bun.sleep(500);
  await expect(loading.getByText("Anna").count()).resolves.toBe(0);
  await expect(count()).resolves.toBe(loads.length + 1);
});

test("an app that goes on while its page is already loaded anew after a log-out leaves the note for the next page", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await loading.route(
    (url) => url.pathname === "/app.js",
    async (route) => {
      const answer = await route.fetch();
      const body = `await new Promise((resolve) => { globalThis.goOn = resolve; });\n${await answer.text()}`;
      await route.fulfill({ response: answer, body });
    },
    { times: 1 },
  );
  await loading.goto("/?member&quiet");
  await loading.waitForFunction("globalThis.goOn !== undefined");
  await slowPage(loading);
  await loading.evaluate(
    'new BroadcastChannel("page-person").addEventListener("message", () => setTimeout(goOn, 100))',
  );
  await last.evaluate(LOG_OUT);
  await expect
    .poll(() => loading.url(), { timeout: 5000 })
    .toMatch(/\/signin\?signed_out$/u);
  await loading.getByText("the sign-in form").waitFor();
});

test("a page that sees the cookie of a log-out just before the message asks only once for the start page", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await loading.addInitScript(`
    const wait = globalThis.setTimeout;
    const first = document.cookie;
    globalThis.setTimeout = (run, ms) => {
      const look = () => document.cookie === first ? wait(look, 1) : run();
      return wait(ms === 100 ? look : run, ms === 100 ? 1 : ms);
    };
    const listen = BroadcastChannel.prototype.addEventListener;
    BroadcastChannel.prototype.addEventListener = function (kind, run) {
      listen.call(this, kind, (event) => wait(run, 60, event));
    };`);
  const release = await hold(loading, "/?quiet&member", "/app.js");
  await loading.getByText("Anna's package").waitFor();
  await slowPage(loading);
  const asked: string[] = [];
  loading.on("request", (request) => {
    if (request.isNavigationRequest()) {
      asked.push(new URL(request.url()).pathname);
    }
  });
  await last.evaluate(LOG_OUT);
  await expect
    .poll(() => loading.url(), { timeout: 5000 })
    .toMatch(/\/signin\?signed_out$/u);
  release();
  expect(asked.filter((pathname) => pathname === "/")).toHaveLength(1);
});

test("an app that starts looks for a log-out that its page was not told of", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?quiet", "/app.js");
  const drawn = loading.getByText("Anna's package");
  await drawn.waitFor();
  await Bun.sleep(300);
  await last.evaluate(
    `BroadcastChannel.prototype.postMessage = () => undefined; fetch("/down").then(() => ${LOG_OUT})`,
  );
  release();
  await drawn.waitFor({ state: "detached", timeout: 5000 });
  await expect(loading.getByText("Anna").count()).resolves.toBe(0);
});

test("an app that starts goes on with the channel that its page already listens to, so it misses no log-out", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await loading.addInitScript(`
    globalThis.BroadcastChannel = class extends BroadcastChannel {
      constructor(name) {
        super(name);
        if (globalThis.isLate) this.addEventListener("message", (event) => event.stopImmediatePropagation());
      }
    };`);
  const release = await hold(loading, "/", "/app.js");
  await loading.getByText("Anna's package").waitFor();
  await loading.evaluate("globalThis.isLate = true");
  release();
  await loading.getByText("Anna's notes").waitFor();
  await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
  await loading.waitForURL("**/signin?signed_out", { timeout: 5000 });
  await expect(loading.getByText("Anna").count()).resolves.toBe(0);
});

test("a mark of an old log-out never keeps a new one from dropping the way back", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?member&quiet", "/app.js");
  await loading.getByText("Anna's package").waitFor();
  await loading.evaluate(
    'sessionStorage.setItem("logged-out-at", Date.now() - 120_000 + " " + location.origin + "/old")',
  );
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForURL("**/signin?signed_out", { timeout: 5000 });
  await expect(loading.getByText("the sign-in form").count()).resolves.toBe(1);
});

test("a page that is loaded anew when the next person logs out too never shows that person's data", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const asked = Promise.withResolvers<undefined>();
  const gate = Promise.withResolvers<undefined>();
  await loading.route(
    (url) => url.pathname === "/",
    async (route) => {
      const answer = await route.fetch();
      asked.resolve(undefined);
      await gate.promise;
      await route.fulfill({ response: answer }).catch(() => undefined);
    },
    { times: 1 },
  );
  const releaseAnna = await hold(loading, "/?quiet");
  await last.evaluate(LOG_OUT);
  await signIn("bert");
  releaseAnna();
  await asked.promise;
  await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
  await Bun.sleep(300);
  gate.resolve(undefined);
  await loading.locator("input").waitFor();
  await Bun.sleep(500);
  await expect(loading.getByText("package").count()).resolves.toBe(0);
});

test("a second log-out before the sign-in page has started still drops the way back of the old page", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?member&quiet");
  const gate = Promise.withResolvers<undefined>();
  await loading.route("**/app.js", async (route) => {
    await gate.promise;
    await route.continue().catch(() => undefined);
  });
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForURL("**/signin?callbackUrl=**", { waitUntil: "commit" });
  await loading.getByText("the sign-in form").waitFor();
  await last.evaluate(LOG_OUT);
  await Bun.sleep(300);
  gate.resolve(undefined);
  await loading.waitForURL("**/signin?signed_out");
  await expect(loading.getByText("the sign-in form").count()).resolves.toBe(1);
});

test("a mark of an old log-out never changes the address of a sign-in page that is loaded anew much later", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const page = await signIn("nobody");
  await page.goto("/signin?invite=7");
  await page.evaluate(
    'sessionStorage.setItem("logged-out-at", Date.now() - 120_000 + " " + location.origin + "/patients/7")',
  );
  await page.reload();
  await page.locator("input").waitFor();
  await Bun.sleep(500);
  expect(new URL(page.url()).search).toBe("?invite=7");
});

test("a page that names nobody still starts in a browser that refuses the channel between tabs", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  await context.addInitScript(refusing("the channel"));
  const page = await signIn("anna");
  const failed: string[] = [];
  page.on("pageerror", ({ message }) => failed.push(message));
  await page.goto("/?nobody");
  await page.getByText("Anna's notes").waitFor();
  expect(failed).toStrictEqual([]);
});

test("a page that names its person starts and logs out in a browser that refuses the channel between tabs", async () => {
  expect.hasAssertions();
  const { context, signIn } = await start();
  await context.addInitScript(refusing("the channel"));
  const page = await signIn("anna");
  const failed: string[] = [];
  page.on("pageerror", ({ message }) => failed.push(message));
  await open(page, "Anna");
  await page.evaluate("tellLoggedOut()");
  await expect(page.evaluate("isLoggedOut()")).resolves.toBe(true);
  expect(failed).toStrictEqual([]);
});

test("a clock that was set back a little never loads a page of the new sign-in anew when its app starts late", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const page = await signIn("anna");
  await page.evaluate(
    'document.cookie = "logged-out-at=" + (Date.now() + 1500) + "; path=/"',
  );
  const release = await hold(page, "/", "/app.js");
  await page.getByText("Anna's package").waitFor();
  const { loads } = await facts();
  await Bun.sleep(2000);
  release();
  await page.getByText("Anna's notes").waitFor();
  await Bun.sleep(300);
  await expect(facts()).resolves.toMatchObject({ loads });
});

test("a page that opens between two log-outs hears the second one, also when the clock gives both the same time", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  await last.evaluate("{ const now = Date.now(); Date.now = () => now; }");
  await last.evaluate(LOG_OUT);
  const loading = await signIn("bert");
  const release = await hold(loading, "/?quiet", "/app.js");
  const drawn = loading.getByText("Bert's package");
  await drawn.waitFor();
  await last.evaluate(LOG_OUT);
  await drawn.waitFor({ state: "detached" });
  release();
  await loading.locator("input").waitFor();
  await expect(loading.getByText("Bert").count()).resolves.toBe(0);
});

test.each(["/", "/app.js"])(
  "a tab whose %s comes only after the log-out ends at the plain sign-in page, and a later visit keeps its way back",
  async (late) => {
    expect.hasAssertions();
    const { facts, signIn } = await start();
    const last = await open(await signIn("anna"), "Anna");
    const loading = await signIn("anna");
    const release = await hold(loading, "/?member&quiet", late);
    await (late === "/"
      ? undefined
      : loading.getByText("Anna's package").waitFor());
    await last.evaluate(`fetch("/down").then(() => ${LOG_OUT})`);
    release();
    await loading.waitForURL("**/signin?signed_out");
    await loading.getByText("the sign-in form").waitFor();
    const { forms } = await facts();
    await Bun.sleep(500);
    await expect(facts()).resolves.toMatchObject({ forms });
    await loading.goto("/?member");
    await loading.getByText("the sign-in form").waitFor();
    await Bun.sleep(300);
    expect(new URL(loading.url()).search).toBe("?callbackUrl=/patients/7");
  },
);

test.each(["keeps", "refuses"])(
  "a page that is opened in the same tick of a coarse clock as the log-out is loaded anew only once, when the browser %s its storage",
  async (kind) => {
    expect.hasAssertions();
    const { context, facts, signIn } = await start();
    const last = await open(await signIn("anna"), "Anna");
    const next = await context.newPage();
    for (const tab of [last, next]) {
      await tab.addInitScript(
        "{ const real = Date.now; Date.now = () => Math.floor(real() / 3000) * 3000; performance.now = () => performance.getEntriesByType('navigation')[0].fetchStart; }",
      );
      if (kind === "refuses") {
        await tab.addInitScript(NO_STORAGE);
      }
    }
    await open(last, "Anna");
    await Bun.sleep(3000 - (Date.now() % 3000) + 50);
    await last.evaluate(LOG_OUT);
    await last.close();
    const { loads } = await facts();
    await next.goto("/signin?as=bert");
    await next.goto("/", { waitUntil: "commit" }).catch(() => undefined);
    await next.getByText("Bert's notes").waitFor();
    await Bun.sleep(500);
    const after = await facts();
    expect(after.loads).toHaveLength(loads.length + 2);
  },
);

test.each([
  ["page", "/", "/?search=a-name#part"],
  ["page, which says that the server failed,", "/", "/?broken&search=a-name"],
  ["page, whose addresses start at another site,", "/", "/?base&search=a-name"],
  ["script", "/app.js", "/?search=a-name#part"],
])(
  "a tab whose %s comes only after the log-out opens the next person's start page, and Back never leads to the address of the last one",
  async (_, late, address) => {
    expect.hasAssertions();
    const { origin, signIn } = await start();
    const last = await open(await signIn("anna"), "Anna");
    const loading = await signIn("anna");
    const release = await hold(loading, address, late);
    await (late === "/"
      ? undefined
      : loading.getByText("Anna's package").waitFor());
    const gate = Promise.withResolvers<undefined>();
    await loading.route(
      (url) => url.pathname === "/",
      async (route) => {
        await gate.promise;
        await route.continue().catch(() => undefined);
      },
    );
    await last.evaluate(LOG_OUT);
    await signIn("bert");
    release();
    gate.resolve(undefined);
    await loading.getByText("Bert's notes").waitFor();
    expect(loading.url()).toBe(`${origin}/`);
    await expect(loading.evaluate(VISITED)).resolves.not.toContain("a-name");
  },
);

test.each([
  [
    "leads nowhere after a log-out that the tab told of",
    "tellLoggedOut();",
    false,
  ],
  ["leads to the page after a session that only ran out", "", true],
])("back from the sign-in page %s", async (_, first, isKept) => {
  expect.hasAssertions();
  const { signIn } = await start();
  const tab = await signIn("anna");
  await tab.goto("/?search=a-name");
  await tab.getByText("Anna's notes").waitFor();
  await signIn("nobody");
  await tab.evaluate(`${first} void client.invalidateQueries()`);
  await tab.getByText("the sign-in form").waitFor();
  const visited = String(await tab.evaluate(VISITED));
  expect(visited.includes("a-name")).toBe(isKept);
});

test("a tab that was still loading gives the reason at the sign-in page, also when its old page opens for nobody and leads on", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?leads&quiet");
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForURL("**/signin?signed_out", { timeout: 5000 });
  await expect(loading.getByText("the sign-in form").count()).resolves.toBe(1);
});

test("a tab that was still loading notes no address of the last person, also when its app never starts", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?search=a-name");
  await loading.route("**/app.js", async (route) => route.abort());
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForURL(`${origin}/`);
  const noted = await loading.evaluate(
    'sessionStorage.getItem("logged-out-at")',
  );
  expect(String(noted).split(" ")[1]).toBe(`${origin}/`);
});

test("a link that is redirected only after the log-out opens the next person's start page", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const asked = loading.waitForRequest("**/go");
  void loading.goto("/go", { waitUntil: "commit" }).catch(() => undefined);
  await asked;
  await last.evaluate(LOG_OUT);
  await signIn("bert");
  await last.evaluate('fetch("/redirect")');
  await loading.getByText("Bert's notes").waitFor();
  await expect.poll(() => loading.url()).toBe(`${origin}/`);
});

test("a tab that hears of a log-out after a click on a link, but finds no sign-in address, opens the next person's start page", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const other = await open(await signIn("anna"), "Anna");
  await other.evaluate(`
    document.querySelector("meta[name=page-person]").remove();
    history.pushState(null, "", "/?search=a-name");
    globalThis.fails = true;`);
  await last.evaluate(LOG_OUT);
  await other.waitForFunction("isLoggedOut()");
  await open(await signIn("bert"), "Bert");
  await other.getByText("Bert's notes").waitFor();
  expect(other.url()).toBe(`${origin}/`);
});

test("a page that is opened in the same moment as the log-out keeps its address", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const tab = await signIn("bert");
  await tab.addInitScript(
    'document.cookie = "logged-out-at=" + (Date.now() - performance.now() + 1) + "; path=/"',
  );
  const asked = tab.waitForRequest("**/go");
  const opened = tab.goto("/go");
  await asked;
  await Bun.sleep(50);
  await signIn("bert").then(async (next) =>
    next.evaluate('fetch("/redirect")'),
  );
  await opened;
  await tab.getByText("Bert's notes").waitFor();
  await Bun.sleep(300);
  expect(tab.url()).toBe(`${origin}/?search=a-name`);
  const { loads } = await facts();
  expect(loads).toHaveLength(1);
});

test("a person who signs in on a sign-in page that was still loading at a log-out keeps what its address says", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/signin?invite=7", "/signin");
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForFunction("globalThis.isLoggedOut?.()");
  await signIn("bert");
  await loading.evaluate(
    'history.pushState(null, "", "/?invite=7"); void ask().catch(() => undefined)',
  );
  await loading.getByText("Bert's notes").waitFor();
  expect(loading.url()).toBe(`${origin}/?invite=7`);
});

test("a tab that hears of a log-out but finds no sign-in address opens the next person's start page", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const other = await signIn("anna");
  await other.goto("/?search=a-name");
  await other.getByText("Anna's notes").waitFor();
  await other.evaluate("globalThis.fails = true");
  await last.evaluate(LOG_OUT);
  await other.waitForFunction("isLoggedOut()");
  await open(await signIn("bert"), "Bert");
  await other.getByText("Bert's notes").waitFor();
  await other.getByText(OTHER).waitFor();
  expect(other.url()).toBe(`${origin}/`);
});

test("a sign-in page that is still loading at a log-out keeps what its address says", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/signin?invite=7", "/signin");
  await last.evaluate(LOG_OUT);
  release();
  await loading.getByText("the sign-in form").waitFor();
  await Bun.sleep(500);
  expect(new URL(loading.url()).search).toBe("?invite=7");
});

test("a tab that left its old page before the app started keeps the way back of a later visit", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const release = await hold(loading, "/?member&quiet");
  await loading.route("**/app.js", async (route) => route.abort());
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForURL("**/signin?callbackUrl=**");
  await loading.unroute("**/app.js");
  await loading.goto("/?member");
  await loading.getByText("the sign-in form").waitFor();
  await Bun.sleep(300);
  expect(new URL(loading.url()).search).toBe("?callbackUrl=/patients/7");
});

test("a tab that was still loading leaves without an error, and without the way back of the last person, when the browser refuses its storage", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  const failed: string[] = [];
  loading.on("pageerror", ({ message }) => failed.push(message));
  await loading.addInitScript(NO_STORAGE);
  const release = await hold(loading, "/?member&quiet");
  await last.evaluate(LOG_OUT);
  release();
  await loading.getByText("the sign-in form").waitFor();
  expect(failed).toStrictEqual([]);
  expect(new URL(loading.url()).search).toBe("?callbackUrl=/");
});

test("a sign-in address that comes late never empties the form that somebody already fills in", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const last = await open(await signIn("anna"), "Anna");
  const loading = await signIn("anna");
  await loading.addInitScript("globalThis.wait = 1500");
  const failed: string[] = [];
  loading.on("pageerror", ({ message }) => failed.push(message));
  const release = await hold(loading, "/?member&quiet");
  await last.evaluate(LOG_OUT);
  release();
  await loading.waitForURL("**/signin?callbackUrl=**");
  await loading.locator("input").fill("my name");
  await Bun.sleep(2000);
  await expect(typed(loading)).resolves.toBe("my name");
  expect(failed).toStrictEqual([]);
});

test("a save from before the page stayed, because it found no sign-in address, never makes it leave later", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  const { promise, resolve } = Promise.withResolvers<undefined>();
  await first.route(
    "**/api/notes",
    async (route) => {
      await promise;
      await route.fulfill({ status: 401, json: {} });
    },
    { times: 1 },
  );
  const held = first.waitForRequest((request) => request.method() === "POST");
  await save(first);
  await held;
  await first.evaluate("globalThis.fails = true");
  await signIn("nobody");
  await first.evaluate("void client.invalidateQueries()");
  await first.getByText("Anna's notes").waitFor({ state: "detached" });
  await first.evaluate("globalThis.fails = false");
  await signIn("again");
  const answered = first.waitForResponse(
    (answer) => answer.request().method() === "POST",
  );
  resolve(undefined);
  await answered;
  await Bun.sleep(500);
  expect(new URL(first.url()).pathname).toBe("/");
  await first.getByText("Anna's notes").waitFor();
});

test.each(["finds the address", "has asked for the sign-in page"])(
  "a log-out wins over an earlier departure that still %s",
  async (step) => {
    expect.hasAssertions();
    const { signIn } = await start();
    const first = await open(await signIn("anna"), "Anna");
    const last = await open(await signIn("anna"), "Anna");
    const isLate = step.startsWith("has asked");
    await first.evaluate(`globalThis.wait = ${isLate ? 0 : 1000}`);
    const held = isLate
      ? Promise.withResolvers<undefined>()
      : { promise: undefined, resolve: () => undefined };
    await first.route(
      (url) => url.pathname === "/signin" && url.search === "",
      async (route) => {
        held.resolve(undefined);
        await Bun.sleep(3000);
        await route.continue().catch(() => undefined);
      },
    );
    await signIn("nobody");
    await first.evaluate("void client.invalidateQueries()");
    await (isLate ? held.promise : Bun.sleep(300));
    await last.evaluate("tellLoggedOut()");
    await first.getByText("the sign-in form").waitFor();
    expect(new URL(first.url()).search).toBe("?signed_out");
  },
);

test.each([
  ["bert", "a plain request"],
  ["bert", "a query"],
  ["nobody", "a query"],
])(
  "an answer for %s to %s from before the page stayed never makes it leave a second time, and a new question does",
  async (key, kind) => {
    expect.hasAssertions();
    const { signIn } = await start();
    const first = await open(await signIn("anna"), "Anna");
    await first.evaluate(
      'globalThis.tries = 0; navigation.addEventListener("navigate", (event) => { if (!event.destination.sameDocument) { tries += 1; event.preventDefault(); } })',
    );
    const { promise, resolve } = Promise.withResolvers<undefined>();
    await first.route(
      "**/api/notes",
      async (route) => {
        await promise;
        await route.continue();
      },
      { times: 1 },
    );
    await first.evaluate(
      `void ${kind === "a query" ? 'client.fetchQuery({ queryKey: ["late"], queryFn: () => ask() })' : "ask()"}.catch(() => undefined)`,
    );
    await signIn(key);
    const ask = "ask().catch(() => undefined)";
    await first.evaluate(
      key === "bert" ? ask : "void client.invalidateQueries()",
    );
    await expect
      .poll(async () => first.evaluate("tries"), { timeout: 25_000 })
      .toBe(1);
    await first
      .getByText("Anna's notes")
      .waitFor({ state: "detached", timeout: 25_000 });
    const answered = first.waitForResponse("**/api/notes");
    resolve(undefined);
    await answered;
    await Bun.sleep(500);
    await expect(first.evaluate("tries")).resolves.toBe(1);
    await first.evaluate(
      key === "bert" ? ask : "void client.invalidateQueries()",
    );
    await expect
      .poll(async () => first.evaluate("tries"), { timeout: 5000 })
      .toBe(2);
  },
);

test("a tab that could not leave after a log-out forgets it once the same person is signed in again", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  const last = await open(await signIn("anna"), "Anna");
  await first.evaluate(
    'globalThis.stop = (event) => event.preventDefault(); navigation.addEventListener("navigate", stop)',
  );
  await last.evaluate(LOG_OUT);
  await expect
    .poll(async () => first.evaluate("isLoggedOut()"), { timeout: 5000 })
    .toBe(true);
  await first.getByText("Anna's notes").waitFor({ state: "detached" });
  await first.evaluate("ask().catch(() => undefined)");
  await expect(first.evaluate("isLoggedOut()")).resolves.toBe(true);
  await signIn("again");
  await first.evaluate("void client.invalidateQueries()");
  await first.getByText("Anna's notes").waitFor();
  await expect(first.evaluate("isLoggedOut()")).resolves.toBe(false);
  await first.evaluate('navigation.removeEventListener("navigate", stop)');
  await signIn("nobody");
  await first.evaluate("void client.invalidateQueries()");
  await first.getByText("the sign-in form").waitFor();
  expect(new URL(first.url()).search).toBe("");
});

test("only one departure after a log-out is free, so a page that cannot leave still gives up after three more", async () => {
  expect.hasAssertions();
  const { context } = await start();
  const tab = await context.newPage();
  await tab.goto("/signin?as=anna");
  await open(tab, "Anna");
  await tab.evaluate(
    'globalThis.tries = 0; navigation.addEventListener("navigate", (event) => { tries += 1; event.preventDefault(); })',
  );
  await tab.evaluate('fetch("/signin?as=nobody").then(tellLoggedOut)');
  for (const _ of [1, 2, 3, 4, 5, 6]) {
    await tab.evaluate("reportSignedOut()");
  }
  await expect(tab.evaluate("tries")).resolves.toBe(4);
  await expect(tab.evaluate("isLoggedOut()")).resolves.toBe(true);
});

test("typed text stays in the other tabs when a session runs out and the same person signs in again", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await first.locator("input").fill("Anna's note");
  const other = await signIn("nobody");
  await other.goto("/signin");
  await Bun.sleep(500);
  await open(await signIn("again"), "Anna");
  await Bun.sleep(500);
  await expect(typed(first)).resolves.toBe("Anna's note");
});

test("a session that runs out keeps the page for the same person, and opens the start page for someone else", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const page = await signIn("anna");
  await page.goto("/?search=a-name");
  await page.getByText("Anna's notes").waitFor();
  await signIn("nobody");
  await open(await signIn("again"), "Anna");
  await Bun.sleep(500);
  await page.evaluate("client.invalidateQueries()");
  await page.getByText("Anna's notes").waitFor();
  expect(page.url()).toBe(`${origin}/?search=a-name`);
  await signIn("nobody");
  await open(await signIn("bert"), "Bert");
  await page.getByText(OTHER).waitFor();
  await page.getByText("Bert's notes").waitFor();
  expect(page.url()).toBe(`${origin}/`);
  await expect(page.evaluate(VISITED)).resolves.not.toContain("a-name");
});

test("a start page that still names the last person is opened at most three times, and then says why", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const page = await signIn("anna");
  const old = await page.request.get("/");
  const body = await old.text();
  const opened: string[] = [];
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      opened.push(route.request().url());
      await route.fulfill({ body, contentType: "text/html" });
    },
  );
  await signIn("bert");
  await page.goto("/");
  await page.getByText("other_person").waitFor();
  await Bun.sleep(300);
  expect(opened).toHaveLength(4);
  await expect(page.getByText("notes").count()).resolves.toBe(0);
});

test("the next person gets their own start page, also when the browser kept the last person's against the rules", async () => {
  expect.hasAssertions();
  const { context, origin, signIn } = await start();
  const page = await signIn("anna");
  await context.request.get("/kept");
  await open(page, "Anna");
  await page.goto("/?search=a-name");
  await page.getByText("Anna's notes").waitFor();
  await signIn("bert");
  await page.evaluate("void client.invalidateQueries()");
  await page.getByText("Bert's notes").waitFor();
  expect(page.url()).toBe(`${origin}/`);
  await expect(page.evaluate(VISITED)).resolves.not.toContain("a-name");
});

const TALL = `document.addEventListener("DOMContentLoaded", () => { document.documentElement.style.minHeight = "5000px"; })`;
const PLACE = "[location.href, history.state?.at, scrollY]";

test("the next person's start page opens at its top, and a person who stops the page keeps their place", async () => {
  expect.hasAssertions();
  const { context, origin, signIn } = await start();
  await context.addInitScript(TALL);
  const page = await signIn("anna");
  await page.goto("/?search=a-name");
  await page.getByText("Anna's notes").waitFor();
  await page.evaluate(
    'history.replaceState({ at: 7 }, ""); scrollTo(0, 1500); navigation.addEventListener("navigate", ({ destination }) => { if (!destination.sameDocument && !globalThis.isStopped) setTimeout(() => { isStopped = true; stop(); }, 100); })',
  );
  const held = Promise.withResolvers<undefined>();
  await page.route(`${origin}/`, async (route) => {
    await held.promise;
    await route.continue();
  });
  await signIn("bert");
  await page.evaluate("void client.invalidateQueries()");
  await page.getByText("other_person").waitFor();
  await expect(page.evaluate(PLACE)).resolves.toStrictEqual([
    `${origin}/?search=a-name`,
    7,
    1500,
  ]);
  held.resolve(undefined);
  await page.evaluate("void client.invalidateQueries()");
  await page.getByText("Bert's notes").waitFor();
  await Bun.sleep(300);
  await expect(page.evaluate(PLACE)).resolves.toStrictEqual([
    `${origin}/`,
    undefined,
    0,
  ]);
});

test("a new sign-in of the same person keeps the text, and a page that shows the last person is loaded anew", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await first.locator("input").fill("my note");
  await open(await signIn("again"), "Anna");
  await Bun.sleep(300);
  await expect(typed(first)).resolves.toBe("my note");
  await save(first);
  await first.getByText("saved").waitFor();
  const { saved, loads } = await facts();
  expect(saved).toStrictEqual([["Anna", "my note"]]);
  expect(loads).toHaveLength(2);
});

async function codeOf(origin: string, name: string) {
  const answer = await fetch(`${origin}/api/notes`, {
    headers: { cookie: `session=${name}` },
  });
  return answer.headers.get("x-page-person");
}

test("a page tells its person only to its own API and only with a change, and takes a stored picture as it is", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  const sent = async (call: string) => {
    const request = first.waitForRequest(() => true);
    await first.evaluate(`void send(${call}).catch(() => undefined)`);
    const { "x-page-person": code } = await request.then((each) =>
      each.headers(),
    );
    return code;
  };
  const own = await codeOf(origin, "anna");
  await expect(sent('"/api/notes", { method: "POST" }')).resolves.toBe(own);
  await expect(sent('"/api/notes"')).resolves.toBeUndefined();
  await expect(
    sent('"http://127.0.0.1:9/notes", { method: "POST" }'),
  ).resolves.toBeUndefined();
  const picture =
    'send("/api/picture", { cache: "default" }).then((answer) => answer.text())';
  await expect(first.evaluate(picture)).resolves.toBe("Anna");
  const bert = await open(await signIn("bert"), "Bert");
  await expect(bert.evaluate(picture)).resolves.toBe("Anna");
  await first.getByText("Bert's notes").waitFor();
  await expect(facts()).resolves.toMatchObject({
    loads: ["/", "/", "/"],
  });
});

test("a tab follows the next person while it still waits for an older read", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await first.route("**/api/notes", () => undefined, { times: 1 });
  const held = first.waitForRequest("**/api/notes");
  await first.evaluate("void client.invalidateQueries()");
  await held;
  await open(await signIn("bert"), "Bert");
  await first.getByText("Bert's notes").waitFor();
  await expect(first.getByText(OTHER).count()).resolves.toBe(1);
});

test("a tab follows the next person while its very first read still runs, and a second start never takes their code", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const first = await signIn("anna");
  await first.route("**/api/notes", () => undefined, { times: 1 });
  const held = first.waitForRequest("**/api/notes");
  await first.goto("/");
  await held;
  await open(await signIn("bert"), "Bert");
  await first.getByText("Bert's notes").waitFor();
  await expect(first.getByText(OTHER).count()).resolves.toBe(1);
  await signIn("anna");
  const code = await codeOf(origin, "anna");
  await first.evaluate(
    `document.querySelector("meta[name=page-person]").content = "${code}"; startAgain();`,
  );
  await first.evaluate(
    'void ask({ method: "POST", body: "Bert\'s" }).catch(() => undefined)',
  );
  await first.getByText("Anna's notes").waitFor();
  await expect(facts()).resolves.toMatchObject({ saved: [] });
});

test("a page that takes 12 seconds to load anew shows no error before, and then says so", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await first.route(
    (url) => url.pathname === "/",
    async (route) => {
      await Bun.sleep(12_000);
      await route.continue();
    },
    { times: 1 },
  );
  await open(await signIn("bert"), "Bert");
  await first.getByText(OTHER).waitFor({ timeout: 20_000 });
  await first.getByText("Bert's notes").waitFor();
});

test("a log-out while the page is loaded anew is never held up, also when people sign in on the start page", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const page = await signIn("anna");
  await page.goto("/?search=a-name");
  await page.getByText("Anna's notes").waitFor();
  await page.evaluate('globalThis.signInAt = "/"');
  const asked: string[] = [];
  const held = Promise.withResolvers<undefined>();
  await page.route(`${origin}/`, async (route) => {
    asked.push(route.request().url());
    await held.promise;
    await route.continue().catch(() => undefined);
  });
  const other = await open(await signIn("bert"), "Bert");
  await expect.poll(() => asked.length, { timeout: 5000 }).toBe(1);
  await other.evaluate(LOG_OUT);
  await expect.poll(() => asked.length, { timeout: 5000 }).toBe(2);
  held.resolve(undefined);
});

test("a page that could not be loaded anew shows no address of the last person, and does not say later that someone else signed in", async () => {
  expect.hasAssertions();
  const { origin, signIn } = await start();
  const first = await signIn("anna");
  await first.goto("/?search=a-name");
  await first.getByText("Anna's notes").waitFor();
  await first.route(
    (url) => url.pathname === "/",
    async (route) => route.fulfill({ status: 204 }),
    { times: 1 },
  );
  await open(await signIn("bert"), "Bert");
  const noted = 'sessionStorage.getItem("page-person")';
  await expect
    .poll(async () => first.evaluate(noted), { timeout: 5000 })
    .toBe("left");
  await expect
    .poll(async () => first.evaluate(noted), { timeout: 25_000 })
    .toBeNull();
  await expect(first.evaluate("location.href")).resolves.toBe(`${origin}/`);
  await signIn("anna");
  await open(first, "Anna");
  await expect(first.getByText(OTHER).count()).resolves.toBe(0);
});

test("another account loads the page anew once, and a person who is gone is sent to the sign-in page", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await fetch(`${origin}/person?key=anna&id=a2`);
  await save(first);
  await first.getByText(OTHER).waitFor();
  await first.getByText("Anna's notes").waitFor();
  const { saved, loads } = await facts();
  expect(saved).toStrictEqual([]);
  expect(loads).toHaveLength(2);
  await fetch(`${origin}/person?key=anna`);
  await save(first);
  await first.getByText("the sign-in form").waitFor();
});

test("a page that names nobody, or is from before this check, gets a plain refusal, and a form that the browser sends itself still works", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  const nobody = await signIn("anna");
  await nobody.goto("/?nobody");
  await nobody.getByText("Anna's notes").waitFor();
  await expect(
    nobody.evaluate(
      'ask({ method: "POST" }).catch(({ status, code }) => [status, code === "other_person"])',
    ),
  ).resolves.toStrictEqual([403, false]);
  await expect(nobody.getByText("Anna's notes").count()).resolves.toBe(1);
  const answer = await first.evaluate(
    'fetch("/api/notes", { method: "POST", body: "old" }).then(async (each) => [each.status, await each.json()])',
  );
  expect(answer).toMatchObject([403, { error: { code: "forbidden" } }]);
  await expect(facts()).resolves.toMatchObject({ saved: [] });
  await first.setContent(
    '<form method="post" action="/api/notes"><button name="note" value="form">Send</button></form>',
  );
  await first.getByText("Send").click();
  await first.getByText("saved").waitFor();
  await expect(facts()).resolves.toMatchObject({
    saved: [["Anna", "note=form"]],
  });
});

test("the API refuses only a change of a page, and leaves a program and an older door alone", async () => {
  expect.hasAssertions();
  const { origin } = await start();
  const ask = async (headers: Record<string, string>, method = "POST") => {
    const answer = await fetch(`${origin}/api/notes`, { method, headers });
    return [answer.status, answer.headers.has("x-page-person")];
  };
  const own = { cookie: "session=anna" };
  const page = { "sec-fetch-mode": "cors" };
  const other = { "x-page-person": "other" };
  await expect(
    Promise.all([
      ask({ ...own, ...page }),
      ask({ ...own, ...page }, "GET"),
      ask({ ...own, "sec-fetch-site": "same-origin" }),
      ask({ ...own, "sec-fetch-mode": "navigate" }),
      ask(own),
      ask({ ...own, ...other }),
      ask({ authorization: "Bearer anna", ...page, ...other }),
    ]),
  ).resolves.toStrictEqual([
    [403, true],
    [200, true],
    [200, true],
    [200, true],
    [200, true],
    [403, true],
    [200, false],
  ]);
});
