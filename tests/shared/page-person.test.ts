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
