import { expect, test } from "vitest";

import { run } from "./run-shared.ts";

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
