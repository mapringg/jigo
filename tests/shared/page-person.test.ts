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
  let isDown = false, isForMembers = false;
  const redirect = Promise.withResolvers();
  const nameOf = (c) => /session=(\\w+)/.exec(c.req.header("cookie") ?? "")?.[1] ?? /^Bearer (\\w+)/.exec(c.req.header("authorization") ?? "")?.[1];
  const api = new Hono()
    .use(async (c, next) => {
      asked.push(c.req.method + " " + c.req.path);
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
    if (pathname === "/down") { isDown = true; return new Response(); }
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
    return new Response("<!doctype html><head>" + (searchParams.has("base") ? "<base href=http://localhost:9/>" : "") + meta.map(({ name, content }) => "<meta name=" + name + " content=" + content + ">").join("") + "<script>" + NEVER_KEPT + "</script></head><body>" + (person ? "<p>" + person[1] + "'s package</p>" : "") + "<div id=app></div><script type=module src=/app.js></script>", { headers: { "content-type": "text/html", "cache-control": "private, no-store" } });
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
  const startAgain = () => leaveWhenSignedOut(client, { signInAddress: async () => { if (globalThis.fails) throw new Error("no address"); const address = isLoggedOut() ? "/signin?signed_out" : "/signin"; return address; }, person: personInPage });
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
  class Broken extends Component {
    state = {};
    static getDerivedStateFromError = (error) => ({ error });
    render() { return this.state.error ? <p>Broken: {this.state.error.code}</p> : this.props.children; }
  }
  const Slow = ({ name }) => <p>{useSuspenseQuery({ queryKey: ["slow", name], queryFn: async ({ signal }) => (await send("/api/" + name, { signal })).text() }).data}</p>;
  const Part = ({ name }) => <Broken><Suspense><Slow name={name} /></Suspense></Broken>;
  const page = new URLSearchParams(location.search).has("slow") ? <><Part name="notes" /><Part name="picture" /></> : <Notes />;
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

async function codeOf(origin: string, name: string) {
  const answer = await fetch(`${origin}/api/notes`, {
    headers: { cookie: `session=${name}` },
  });
  return answer.headers.get("x-page-person");
}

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
