import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { Page } from "playwright-core";
import { expect, onTestFinished, test } from "vitest";

import { linkModules } from "./linked-modules.ts";
import { tree } from "./tree.ts";

const JIGO = path.join(import.meta.dirname, "..");
const SHARED = path.join(JIGO, "src/shared");

const API = `
  import { Hono } from "hono";
  import { onError } from "#/lib/errors.ts";
  import { checkPerson, personCode } from "#/lib/person-check.ts";
  import { openDoor } from "#/lib/api-door.ts";
  const people = { anna: ["a1", "Anna"], again: ["a1", "Anna"], bert: ["b1", "Bert"] };
  const saved = [], asked = [], loads = [], held = {};
  const nameOf = (c) => /session=(\\w+)/.exec(c.req.header("cookie") ?? "")?.[1] ?? /^Bearer (\\w+)/.exec(c.req.header("authorization") ?? "")?.[1];
  const api = new Hono()
    .use(async (c, next) => {
      asked.push(c.req.method + " " + c.req.path);
      const person = people[nameOf(c)];
      if (!person) return c.json({ error: { code: "forbidden", message: "Sign in" } }, 401);
      checkPerson(c, "account", person[0]);
      c.set("who", person[1]);
      await next();
    })
    .get("/api/notes", async (c) => { await held.promise; return new Response(c.var.who + "'s notes"); })
    .get("/api/picture", (c) => new Response(c.var.who, { headers: { "content-type": "image/png", "cache-control": "private, max-age=600" } }))
    .post("/api/notes", async (c) => { saved.push([c.var.who, await c.req.text()]); return c.text("saved"); })
    .onError(onError);
  const inside = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: api.fetch });
  const door = openDoor({ apiUrl: () => String(inside.url), allowed: ["/api/notes", "/api/picture"], cookies: ["session"], headersToApi: ["authorization"] });
  const web = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (request) => {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname.startsWith("/api/")) return door(request);
    if (pathname === "/app.js") return new Response(Bun.file("app.js"));
    if (pathname === "/hold") { Object.assign(held, Promise.withResolvers()); return new Response(); }
    if (pathname === "/answer") { held.resolve(); return new Response(); }
    if (pathname === "/facts") return Response.json({ saved, asked, loads });
    if (pathname === "/person") { people[searchParams.get("key")] = searchParams.has("id") ? [searchParams.get("id"), "Anna"] : undefined; return new Response(); }
    const name = searchParams.get("as");
    if (pathname === "/signin") return new Response("the sign-in form", { headers: { "content-type": "text/html", ...(name && { "set-cookie": "session=" + name + "; path=/; HttpOnly" }) } });
    if (pathname !== "/") return new Response("", { status: 404 });
    loads.push(searchParams.has("late") ? "late" : "usual");
    const code = searchParams.has("late") && loads.filter((each) => each === "late").length === 1 ? personCode("account", "a1") : undefined;
    return new Response("<body><script>setTimeout(() => { globalThis.rendered = " + JSON.stringify(code) + "; }, " + (searchParams.get("late") || 0) + ")</script><div id=app></div><script type=module src=/app.js></script>", { headers: { "content-type": "text/html", "cache-control": "private, no-store" } });
  } });
  console.log(web.url.origin);`;

const APP = `
  import { QueryClientProvider, useMutation, useQuery } from "@tanstack/react-query";
  import { useEffect, useState } from "react";
  import { createRoot } from "react-dom/client";
  import { createApiFetch } from "#/lib/api-client.ts";
  import { wasLoadedForOtherPerson } from "#/lib/page-person.ts";
  import { queryClientWith } from "#/lib/query-client.ts";
  import { RequestError } from "#/lib/request-error.ts";
  import { leaveWhenSignedOut } from "#/lib/signed-out.ts";
  const client = queryClientWith();
  leaveWhenSignedOut(client, { signInAddress: () => "/signin", person: () => globalThis.rendered });
  const send = createApiFetch({ address: "" });
  const ask = async (init) => { const answer = await send("/api/notes", init); if (!answer.ok) throw new RequestError({ status: answer.status }); return answer.text(); };
  Object.assign(globalThis, { ask, client, send });
  const Notes = () => {
    const { data } = useQuery({ queryKey: ["notes"], queryFn: () => ask() });
    const [text, setText] = useState("");
    const [isNew, setIsNew] = useState(false);
    const { mutate, data: answer } = useMutation({ mutationFn: () => ask({ method: "POST", body: text }) });
    useEffect(() => { if (wasLoadedForOtherPerson()) setIsNew(true); }, []);
    return <><p role="status">{data}</p>{isNew && <p>Someone else signed in</p>}<input value={text} onChange={({ target }) => setText(target.value)} /><button onClick={() => mutate()}>Save</button><p>{answer}</p></>;
  };
  createRoot(document.getElementById("app")).render(<QueryClientProvider client={client}><Notes /></QueryClientProvider>);`;

type Facts = { saved: string[][]; asked: string[]; loads: string[] };

async function start() {
  const cwd = tree({
    "package.json": '{ "type": "module", "imports": { "#/*": "./*" } }',
    "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx" } }',
    "api.ts": API,
    "app.tsx": APP,
    "lib/error-codes.ts": readFileSync(
      path.join(JIGO, "dev/example-lib/error-codes.ts"),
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

test("a page that was drawn for the last person and arrives late is loaded anew, and the next person keeps their text", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const bert = await open(await signIn("bert"), "Bert");
  await bert.locator("input").fill("Bert's note");
  const late = await signIn("bert");
  await late.goto("/?late");
  await late.getByText(OTHER).waitFor();
  await late.getByText("Bert's notes").waitFor();
  await Bun.sleep(300);
  await expect(typed(bert)).resolves.toBe("Bert's note");
  const { loads } = await facts();
  expect(loads).toStrictEqual(["usual", "late", "late"]);
});

test("a page whose own person becomes known after the first answer is loaded anew by itself", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const late = await signIn("bert");
  await late.goto("/?late=400");
  await late.getByText("Bert's notes").waitFor();
  await late.waitForFunction("globalThis.rendered");
  await late.evaluate('void client.setQueryData(["session"], "read")');
  await late.getByText(OTHER).waitFor();
  await expect(facts()).resolves.toMatchObject({ saved: [] });
});

const show = async (tab: Page, code: string | null) =>
  tab.evaluate(`globalThis.rendered = ${JSON.stringify(code)} ?? undefined`);

async function codeOf(origin: string, name: string) {
  const answer = await fetch(`${origin}/api/notes`, {
    headers: { cookie: `session=${name}` },
  });
  return answer.headers.get("x-page-person");
}

test("a page keeps its first person when its data about the session is read again, also after three leaves", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await show(first, await codeOf(origin, "anna"));
  await signIn("bert");
  await show(first, await codeOf(origin, "bert"));
  await save(first);
  await first.getByText(OTHER).waitFor();
  await first.evaluate(
    'sessionStorage.setItem("left-signed-out-at", [Date.now(), Date.now(), Date.now()].join("."))',
  );
  await show(first, await codeOf(origin, "anna"));
  await save(first);
  await first.getByText("Bert's notes").waitFor({ state: "hidden" });
  await show(first, null);
  const again =
    'ask({ method: "POST", body: "again" }).catch(({ code }) => code)';
  await expect(first.evaluate(again)).resolves.toBe("other_person");
  await expect(first.evaluate(again)).resolves.toBe("other_person");
  await expect(facts()).resolves.toMatchObject({ saved: [] });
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
    loads: ["usual", "usual", "usual"],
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

test("a page that could not be loaded anew does not say later that someone else signed in", async () => {
  expect.hasAssertions();
  const { signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
  await first.route(
    (url) => url.pathname === "/",
    async (route) => route.fulfill({ status: 204 }),
    { times: 1 },
  );
  await open(await signIn("bert"), "Bert");
  const noted = 'sessionStorage.getItem("page-person")';
  await expect.poll(async () => first.evaluate(noted)).toBe("left");
  await expect
    .poll(async () => first.evaluate(noted), { timeout: 15_000 })
    .toBeNull();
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

async function openWhileReading(tab: Page, origin: string) {
  await fetch(`${origin}/hold`);
  const asked = tab.waitForRequest("**/api/notes");
  await tab.goto("/");
  await asked;
  await Bun.sleep(100);
  return async () => fetch(`${origin}/answer`);
}

test("a save before the first answer waits for it, and is saved only for the person who opened the page", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const first = await signIn("anna");
  const answerFirst = await openWhileReading(first, origin);
  await first.locator("input").fill("Anna's early note");
  await save(first);
  await Bun.sleep(200);
  await expect(facts()).resolves.toMatchObject({ saved: [] });
  await answerFirst();
  await first.getByText("saved").waitFor();
  const saved = [["Anna", "Anna's early note"]];
  await expect(facts()).resolves.toMatchObject({ saved, loads: ["usual"] });
  const second = await signIn("anna");
  const answerSecond = await openWhileReading(second, origin);
  await second.locator("input").fill("Anna's secret");
  await signIn("bert");
  await save(second);
  await answerSecond();
  await second.getByText(OTHER).waitFor();
  await second.getByText("Bert's notes").waitFor();
  await expect(facts()).resolves.toMatchObject({ saved });
});

test("a save before the first answer is not held up by an API that checks nobody, ends when it is stopped, and counts each read that runs", async () => {
  expect.hasAssertions();
  const { origin, facts, signIn } = await start();
  const first = await signIn("anna");
  const answerFirst = await openWhileReading(first, origin);
  const { status } = await first.evaluate<{ status: number }>(
    'send("/api/picture", { cache: "default" }).then(({ status }) => ({ status }))',
  );
  expect(status).toBe(200);
  await first.route(
    "**/api/notes",
    async (route) => route.fulfill({ body: "unchecked" }),
    { times: 1 },
  );
  await expect(
    first.evaluate('ask({ method: "POST", body: "a" })'),
  ).resolves.toBe("unchecked");
  await expect(
    first.evaluate(
      'ask({ method: "POST", body: "b", signal: AbortSignal.timeout(200) }).catch(({ name }) => name)',
    ),
  ).resolves.toBe("TimeoutError");
  const request =
    'send(new Request("/api/notes", { method: "POST", body: "c" })).then((answer) => answer.text())';
  const later = first.evaluate(request);
  await Bun.sleep(200);
  await expect(facts()).resolves.toMatchObject({ saved: [] });
  await answerFirst();
  await expect(later).resolves.toBe("saved");
  await expect(facts()).resolves.toMatchObject({
    saved: [["Anna", "c"]],
    loads: ["usual"],
  });
});

test("a save from a page whose first read failed is refused, and the page is loaded anew", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await signIn("anna");
  await first.route("**/api/notes", async (route) =>
    route.request().method() === "GET" ? route.abort() : route.fallback(),
  );
  await first.goto("/");
  await first.waitForFunction("client.getQueryCache().getAll()[0].state.error");
  await signIn("bert");
  await first.evaluate(
    'void ask({ method: "POST", body: "Anna\'s secret" }).catch(() => undefined)',
  );
  await first.unroute("**/api/notes");
  await first.getByText(OTHER).waitFor();
  await first.getByText("Bert's notes").waitFor();
  await expect(facts()).resolves.toMatchObject({ saved: [] });
});

test("a page from before this check gets a plain refusal, and a form that the browser sends itself still works", async () => {
  expect.hasAssertions();
  const { facts, signIn } = await start();
  const first = await open(await signIn("anna"), "Anna");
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
    [409, true],
    [200, false],
  ]);
});
