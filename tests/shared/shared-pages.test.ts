import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "../tree.ts";
import { run } from "./run-shared.ts";

const JIGO = path.join(import.meta.dirname, "../..");
const SAY =
  'const say = (result) => { console.log("RESULT " + JSON.stringify(result)); process.exit(0); };';

const runPage = async (code: string) => run(`${SAY}\n${code}`);

const BROWSER = `
  import { queryClientWith } from "#/lib/query-client.ts";
  import { RequestError } from "#/lib/request-error.ts";
  import { isSignedOut, leaveWhenSignedOut } from "#/lib/signed-out.ts";
  const stored = new Map();
  const log = [];
  const go = (address) => { log.push(String(address)); };
  globalThis.CSSStyleSheet = class { insertRule() {} };
  globalThis.MutationObserver = class { observe() {} disconnect() {} takeRecords() { return []; } };
  globalThis.requestAnimationFrame = (draw) => queueMicrotask(draw);
  const reload = () => { log.push("reload"); };
  const at = (href) => {
    const { origin, pathname } = new URL(href);
    globalThis.location = { href, origin, pathname, assign: go, replace: go, reload };
  };
  const browser = (storage = {}) => {
    globalThis.document = { adoptedStyleSheets: [], get cookie() { return ""; }, set cookie(kept) {} };
    globalThis.sessionStorage = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value); }, ...storage };
  };
  const page = (href, options) => {
    at(href);
    const client = queryClientWith();
    leaveWhenSignedOut(client, { person: null, ...options });
    let number = 0;
    return async (status, kind = "read") => {
      number += 1;
      const fail = async () => { throw new RequestError({ status }); };
      await (kind === "read"
        ? client.query({ queryKey: [number], queryFn: fail })
        : client.getMutationCache().build(client, { mutationFn: fail }).execute()).catch(() => undefined);
      await Bun.sleep(1);
    };
  };
  const SIGN_IN = { signInAddress: () => "/signin?expired=1" };
  const HOME = "https://shop.test/notes?page=2";
`;

test("a 401 leaves the page once for the sign-in page, and no other failure does", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser();
    const fail = page(HOME, { ...SIGN_IN, forget: () => { log.push("forget"); } });
    for (const status of [undefined, 400, 403, 404, 500]) await fail(status);
    const before = [...log];
    await Promise.all([fail(401), fail(401), fail(401, "change")]);
    say({ before, log, asks: [401, 403].map((status) => isSignedOut(new RequestError({ status }))), other: isSignedOut(new Error("401")) });`);
  expect(result).toStrictEqual({
    before: [],
    log: ["forget", "https://shop.test/signin?expired=1"],
    asks: [true, false],
    other: false,
  });
});

test("a change that is refused with 401 leaves the page too", async () => {
  expect.hasAssertions();
  await expect(
    runPage(
      `${BROWSER} browser(); await page(HOME, SIGN_IN)(401, "change"); say(log);`,
    ),
  ).resolves.toMatchObject({ result: ["https://shop.test/signin?expired=1"] });
});

test("a sign-in that does not help never sends a person round in circles", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser();
    const now = Date.now;
    const login = { signInAddress: () => "https://login.test/start" };
    let left = 0;
    for (const seconds of [0, 2, 5, 29, 299]) { Date.now = () => now() + seconds * 1000; await page(HOME, login)(401); }
    left = log.length;
    Date.now = () => now() + 301_000;
    await page(HOME, login)(401);
    Date.now = () => now() - 3_600_000;
    await page(HOME, login)(401);
    say([left, log.length]);`);
  expect(result).toStrictEqual([3, 5]);
});

test("the sign-in page never leaves for itself, whatever its address says", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser();
    await page("https://shop.test/signin", SIGN_IN)(401);
    await page("https://shop.test/signin?expired=1#form", SIGN_IN)(401);
    const same = log.length;
    await page("https://shop.test/start", { signInAddress: async () => "https://login.test/start" })(401);
    say([same, log]);`);
  expect(result).toStrictEqual([0, ["https://login.test/start"]]);
});

test("a browser that refuses storage and cookies shows the failure, because nobody can count the times", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser({ getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } });
    await page(HOME, SIGN_IN)(401);
    say(log);`);
  expect(result).toStrictEqual([]);
});

test("many reads that fail together count as one leave, and a page that Back shows again is loaded anew and does nothing else", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser();
    const fail = page(HOME, SIGN_IN);
    await Promise.all(Array.from({ length: 5 }, () => fail(401)));
    const first = log.length;
    const show = (persisted) => globalThis.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    show(false);
    await fail(401);
    const loaded = log.length;
    show(true);
    await fail(401);
    say([first, loaded, log.slice(1)]);`);
  expect(result).toStrictEqual([1, 1, ["reload"]]);
});

test("a read that a server started and the API refused with 401 leaves the page", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    import { dehydrate, hydrate } from "@tanstack/react-query";
    import { hideErrorDetails } from "#/lib/start-guards.ts";
    const cross = (error) => hideErrorDetails.fromSerializable(JSON.parse(JSON.stringify(hideErrorDetails.toSerializable(error))));
    const sentBy = (error, isDone) => {
      const server = queryClientWith();
      const reading = server.query({ queryKey: ["one"], queryFn: async () => { throw error; } });
      reading.catch(() => {});
      const send = () => dehydrate(server, { shouldDehydrateQuery: () => true }).queries.map(({ promise, state, ...query }) => ({
        ...query, state: { ...state, error: state.error && cross(state.error) },
        ...(promise && { promise: promise.catch((failure) => { throw cross(failure); }) }),
      }));
      return isDone ? reading.catch(send) : send();
    };
    const seen = [];
    for (const isDone of [false, true]) {
      for (const error of [new RequestError({ status: 401, reason: "secret" }), new RequestError({ status: 500 }), new Error("secret")]) {
        const queries = await sentBy(error, isDone);
        browser();
        log.length = 0;
        globalThis.location = { href: HOME, origin: "https://shop.test", pathname: "/notes", assign: go, replace: go };
        const client = queryClientWith();
        leaveWhenSignedOut(client, { person: null, ...SIGN_IN });
        hydrate(client, { queries });
        await Bun.sleep(5);
        const failure = client.getQueryCache().getAll()[0].state.error;
        seen.push([log.length, failure.status ?? null, JSON.stringify([failure.message, failure.reason]).includes("secret")]);
        delete globalThis.document;
      }
    }
    say(seen);`);
  const once = [
    [1, 401, false],
    [0, 500, false],
    [0, null, false],
  ];
  expect(result).toStrictEqual([...once, ...once]);
});

test("a sign-in address is asked for once at a time, and again after it failed", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser();
    process.on("unhandledRejection", () => { log.push("told"); });
    let asked = 0;
    const fail = page(HOME, { signInAddress: async () => {
      asked += 1;
      const mine = asked;
      await Bun.sleep(20);
      if (mine === 1) throw new Error("offline");
      return "/signin?state=" + mine;
    } });
    await Promise.all(Array.from({ length: 4 }, () => fail(401)));
    await Bun.sleep(40);
    const first = asked;
    await fail(401);
    await Bun.sleep(40);
    say([first, asked, log, stored.get("left-signed-out-at").split(".").length]);`);
  expect(result).toStrictEqual([
    1,
    2,
    ["told", "https://shop.test/signin?state=2"],
    1,
  ]);
});

test("a forget that fails does not keep a person on the page", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`${BROWSER}
    browser();
    process.on("unhandledRejection", () => { log.push("told"); });
    await page(HOME, { ...SIGN_IN, forget: () => { throw new Error("no"); } })(401);
    await Bun.sleep(5);
    say(log);`);
  expect(result).toStrictEqual(["https://shop.test/signin?expired=1", "told"]);
});

const PRINTS = `
  import { RequestError } from "./lib/request-error.ts";
  const hide = (word) => ["sec", "ret ", word].join("");
  const error = new RequestError({ status: 409, code: "conflict", reason: hide("reason"), requestId: hide("id"), issues: [{ path: "name", message: hide("issue") }], details: { name: hide("detail") }, cause: new TypeError(hide("cause")) });
  const ways = {
    alone: () => console.error("Failed:", error, {}),
    inside: () => console.error({ error }),
    cause: () => console.error(new Error("outer", { cause: error })),
    many: () => console.error(new AggregateError([error], "many")),
    format: () => console.error("%o %s", error, error),
    table: () => console.table([error]),
    text: () => console.error(String(error), error.stack, JSON.stringify({ error })),
    thrown: () => { throw error; },
    rejected: () => { Promise.reject(error); },
  };
  if (process.argv[2] === "read") console.log(error.reason, error.requestId, error.issues[0].message, error.details.name, error.cause.message, Object.keys(error).join());
  else ways[process.argv[2]]();`;

test.each(["bun", "node"])(
  "%s never prints what the API said about a refusal, and code can still read it",
  (runtime) => {
    expect.hasAssertions();
    const cwd = tree({
      "package.json": '{ "type": "module" }',
      "print.ts": PRINTS,
      "lib/request-error.ts": readFileSync(
        path.join(JIGO, "src/shared/request-error.ts"),
        "utf8",
      ),
    });
    symlinkSync(
      path.join(JIGO, "node_modules"),
      path.join(cwd, "node_modules"),
    );
    const print = (way: string) => {
      const { stdout, stderr } = spawnSync(runtime, ["print.ts", way], {
        cwd,
        encoding: "utf8",
      });
      return stdout + stderr;
    };
    expect(print("read").trim()).toBe(
      "secret reason secret id secret issue secret detail secret cause name,isSafeToLog,status,code,mayRepeat,answer",
    );
    expect(print("alone").trim()).toBe(
      "Failed: RequestError: The API refused the request (409, conflict) {}",
    );
    for (const way of [
      "inside",
      "cause",
      "many",
      "format",
      "table",
      "text",
      "thrown",
      "rejected",
    ]) {
      const said = print(way);
      expect(said, way).toMatch(/conflict|refused/u);
      expect(said, way).not.toContain("secret");
    }
  },
);

test("the React Compiler knows that a shared value can change", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { transformSync } from "@babel/core";
    import { createStore } from "#/lib/store.ts";
    const [name] = Object.keys(createStore(1)).filter((key) => key.startsWith("use"));
    const { code } = transformSync("import { sidebar } from './sidebar'; export function Part() { const isOpen = sidebar." + name + "(); return <p>{isOpen ? 'open' : 'closed'}</p>; }", { filename: "/part.jsx", plugins: ["babel-plugin-react-compiler"], parserOpts: { plugins: ["jsx"] }, configFile: false, babelrc: false });
    say({ isCompiled: code.includes("compiler-runtime"), isDrawnOnce: code.includes("memo_cache_sentinel") });`);
  expect(result).toStrictEqual({ isCompiled: true, isDrawnOnce: false });
});

test("a server never leaves a page", async () => {
  expect.hasAssertions();
  await expect(
    runPage(
      `${BROWSER} await page(HOME, { signInAddress: () => { log.push("asked"); return "/"; } })(401); say(log);`,
    ),
  ).resolves.toMatchObject({ result: [] });
});

test("startReads starts every read at once, also one with pages, and a failure stays in its part", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
    import { queryClientWith } from "#/lib/query-client.ts";
    import { startReads } from "#/lib/reads.ts";
    const client = queryClientWith();
    const loose = [];
    process.on("unhandledRejection", (error) => { loose.push(String(error)); });
    const started = startReads(client,
      queryOptions({ queryKey: ["one"], queryFn: async () => "one" }),
      infiniteQueryOptions({ queryKey: ["pages"], queryFn: async ({ pageParam }) => pageParam, initialPageParam: 7, getNextPageParam: () => null }),
      queryOptions({ queryKey: ["broken"], queryFn: async () => { throw new Error("no"); } }));
    const states = client.getQueryCache().getAll().map(({ state }) => state.fetchStatus);
    await Bun.sleep(20);
    say({ started: started ?? null, states, loose, data: ["one", "pages", "broken"].map((key) => client.getQueryData([key]) ?? null) });`);
  expect(result).toStrictEqual({
    started: null,
    states: ["fetching", "fetching", "fetching"],
    loose: [],
    data: ["one", { pages: [7], pageParams: [7] }, null],
  });
});

test("the shared store tells only of a real change, and refuses to hold a person's value on a server", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { createElement } from "react";
    import { renderToString } from "react-dom/server";
    import { createStore } from "#/lib/store.ts";
    const store = createStore(1);
    let refused = "";
    try { store.set(2); } catch (error) { refused = error.message; }
    const onServer = store.get();
    globalThis.window = globalThis;
    store.set(1);
    store.update((value) => value + 4);
    const Shown = () => store.useValue();
    say({ refused, onServer, now: store.get(), shown: renderToString(createElement(Shown)) });`);
  expect(result).toStrictEqual({
    refused: "A server shares a store between all visitors",
    onServer: 1,
    now: 5,
    shown: "1",
  });
});

test("an address has plain text, and comes back as it was", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { parseSearch, stringifySearch } from "#/lib/page-search.ts";
    say({
      written: stringifySearch({ q: "a b&c", page: 2, on: true, tag: ["x", "y"], none: undefined, empty: "", nil: null }),
      nothing: [stringifySearch({}), stringifySearch({ a: undefined })],
      read: parseSearch("?q=a+b%26c&page=2&tag=x&tag=y&empty=&bad=%E0%A4"),
      proto: Object.keys(parseSearch("?__proto__=1")),
    });`);
  expect(result).toStrictEqual({
    written: "?q=a+b%26c&page=2&on=true&tag=x&tag=y&empty=",
    nothing: ["", ""],
    read: { q: "a b&c", page: "2", tag: ["x", "y"], empty: "", bad: "\uFFFD" },
    proto: ["__proto__"],
  });
});

test("a wrong value in the address is left out, and the others stay", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { z } from "zod/mini";
    import { pageSearch } from "#/lib/page-search.ts";
    const check = pageSearch({ q: z.string(), page: z.coerce.number().check(z.int(), z.positive()), sort: z.enum(["new", "old"]), tags: z.array(z.string()) });
    const show = (search) => { const found = check.parse(search); return [found, Object.keys(found)]; };
    say([check.parse({ tags: "a" }), show({ q: "a", page: "2", other: "x" }), show({ q: ["a", "b"], page: "-1", sort: "none", tags: ["a", 1] }), show({})]);`);
  expect(result).toStrictEqual([
    { tags: ["a"] },
    [{ q: "a", page: 2 }, ["q", "page"]],
    [{}, ["q", "page", "sort", "tags"]],
    [{}, []],
  ]);
});

test("a page knows the type of each value in its address", async () => {
  expect.hasAssertions();
  const page = `
    import { createRootRoute, createRoute } from "@tanstack/react-router";
    import { z } from "zod/mini";
    import { pageSearch } from "#/lib/page-search.ts";
    const root = createRootRoute();
    export const notes = createRoute({
      getParentRoute: () => root,
      path: "/notes",
      validateSearch: pageSearch({ q: z.string(), page: z.coerce.number() }),
      loaderDeps: ({ search }) => ({ q: search.q?.trim(), next: (search.page ?? 1) + 1 }),
    });
    export const wrong = createRoute({
      getParentRoute: () => root,
      path: "/wrong",
      validateSearch: pageSearch({ q: z.string() }),
      loaderDeps: ({ search }) => ({ other: search.other }),
    });`;
  const cwd = tree({
    "package.json": '{ "type": "module", "imports": { "#/*": "./*" } }',
    "tsconfig.json": JSON.stringify({
      extends: path.join(JIGO, "config/tsconfig.web.json"),
      compilerOptions: { types: [] },
      include: ["*.ts"],
    }),
    "lib/page-search.ts": readFileSync(
      path.join(JIGO, "src/shared/page-search.ts"),
      "utf8",
    ),
    "page.ts": page,
  });
  symlinkSync(path.join(JIGO, "node_modules"), path.join(cwd, "node_modules"));
  const { stdout } = spawnSync(
    path.join(JIGO, "node_modules/.bin/tsc"),
    ["--noEmit", "-p", cwd],
    { cwd, encoding: "utf8" },
  );
  const problems = stdout
    .split("\n")
    .filter((line) => line.includes("error TS"));
  expect(
    problems.map((line) => line.replace(/^.*error TS\d+: /u, "")),
  ).toStrictEqual([
    "Property 'other' does not exist on type '{ q?: string | undefined; }'.",
  ]);
});

test("a read is asked for twice at most in the browser, however it began on the server", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { dehydrate, hydrate, QueryObserver } from "@tanstack/react-query";
    import { queryClientWith } from "#/lib/query-client.ts";
    import { RequestError } from "#/lib/request-error.ts";
    const down = () => new RequestError({ status: 503, mayRepeat: true });
    const queryKey = ["notes"];
    const askedAfter = async (begin) => {
      const client = queryClientWith();
      let asked = 0;
      const notes = { queryKey, queryFn: async () => { asked += 1; throw down(); } };
      await begin(client, notes);
      new QueryObserver(client, notes).subscribe(() => {});
      await Bun.sleep(200);
      return asked;
    };
    const sent = async (isDone) => {
      const server = queryClientWith();
      const reading = server.query({ queryKey, queryFn: async () => { throw down(); } }).catch(() => undefined);
      if (isDone) await reading;
      return dehydrate(server, { shouldDehydrateQuery: () => true });
    };
    say({
      alone: await askedAfter(() => {}),
      failed: await askedAfter(async (client) => hydrate(client, await sent(true))),
      running: await askedAfter(async (client) => { hydrate(client, await sent(false)); await Bun.sleep(100); }),
      cancelled: await askedAfter(async (client) => { hydrate(client, await sent(false)); await client.cancelQueries({ queryKey }); }),
      disabled: await askedAfter((client) => { new QueryObserver(client, { queryKey, enabled: false }).subscribe(() => {}); }),
      reset: await askedAfter(async (client) => { client.setQueryData(queryKey, []); await client.resetQueries({ queryKey }); }),
    });`);
  expect(result).toStrictEqual({
    alone: 2,
    failed: 2,
    running: 2,
    cancelled: 2,
    disabled: 2,
    reset: 2,
  });
});

test("whoever waits for a read of the server gets the fresh one, and nobody is told of a failure that ends well", async () => {
  expect.hasAssertions();
  const { result } = await runPage(`
    import { dehydrate, hydrate, QueryCache, QueryObserver, skipToken } from "@tanstack/react-query";
    import { queryClientWith } from "#/lib/query-client.ts";
    import { RequestError } from "#/lib/request-error.ts";
    const down = () => new RequestError({ status: 503, mayRepeat: true });
    const queryKey = ["notes"];
    const notes = { queryKey, queryFn: async () => "every note" };
    const waitedBy = async (wait) => {
      const told = [];
      const server = queryClientWith();
      const failing = Promise.withResolvers();
      server.query({ queryKey, queryFn: async () => failing.promise, retry: false }).catch(() => {});
      const client = queryClientWith({ queryCache: new QueryCache({ onError: (error) => { told.push(error.message); } }) });
      hydrate(client, dehydrate(server, { shouldDehydrateQuery: () => true }));
      const waiting = wait(client).catch((error) => error.message);
      failing.reject(down());
      return { got: await Promise.race([waiting, Bun.sleep(300).then(() => "nothing")]), told: told.length };
    };
    const shown = (client, options) => {
      const observer = new QueryObserver(client, options);
      observer.subscribe(() => {});
      return observer;
    };
    const lastly = async (observer) => { await Bun.sleep(100); return observer.getCurrentResult().data ?? "nothing"; };
    say({
      part: await waitedBy(async (client) => lastly(shown(client, notes))),
      another: await waitedBy(async (client) => lastly(shown(client, { queryKey: ["found"], queryFn: async () => "found " + await client.query(notes) }))),
      button: await waitedBy(async (client) => client.query(notes)),
      old: await waitedBy(async (client) => client.fetchQuery(notes)),
      disabled: await waitedBy(async (client) => (await shown(client, { ...notes, enabled: false }).refetch({ cancelRefetch: false })).data ?? "nothing"),
      besideReader: await waitedBy(async (client) => { const part = shown(client, notes); shown(client, { queryKey, enabled: false }); return lastly(part); }),
      besideSkipped: await waitedBy(async (client) => { const part = shown(client, notes); shown(client, { queryKey, queryFn: skipToken }); return lastly(part); }),
      buttonBesideReader: await waitedBy(async (client) => { const answer = client.query(notes); shown(client, { queryKey, enabled: false }); return answer; }),
      refresh: await waitedBy(async (client) => { shown(client, notes); await client.refetchQueries({ queryKey }, { throwOnError: true, cancelRefetch: false }); return client.getQueryData(queryKey); }),
    });`);
  expect(result).toStrictEqual({
    part: { got: "every note", told: 0 },
    another: { got: "found every note", told: 0 },
    button: { got: "every note", told: 0 },
    old: { got: "every note", told: 0 },
    disabled: { got: "every note", told: 0 },
    besideReader: { got: "every note", told: 0 },
    besideSkipped: { got: "every note", told: 0 },
    buttonBesideReader: { got: "every note", told: 0 },
    refresh: { got: "every note", told: 0 },
  });
});
