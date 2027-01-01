import { expect, test } from "vitest";

import { run } from "./run-shared.ts";

const CLIENT = `
  import { hc } from "hono/client";
  import { createApiClient, createApiFetch, read } from "#/lib/api-client.ts";
  import { queryClientWith } from "#/lib/query-client.ts";
  const retry = queryClientWith().getDefaultOptions().queries.retry;
  const asked = [];
  const refusal = (status, code) => Response.json({ error: { code, message: "No.", details: { left: 1 }, requestId: "r1" } }, { status });
  const answers = {
    "/api/notes": () => Response.json({ items: [1] }),
    "/api/empty": () => new Response(null, { status: 204 }),
    "/api/refused": () => refusal(409, "conflict"),
    "/api/broken": () => refusal(500, "internal"),
    "/api/text": () => new Response("Bad Gateway", { status: 502 }),
    "/api/late": () => refusal(504, "upstream_timeout"),
    "/api/not-json": () => new Response("<html>", { headers: { "content-type": "application/json" } }),
    "/api/silent": () => new Promise(() => {}),
    "/api/slow": async () => { await Bun.sleep(300); return Response.json({ slow: true }); },
    "/api/stalls": () => new Response(new ReadableStream({ start: (c) => c.enqueue(new TextEncoder().encode('{"a":')) }), { headers: { "content-type": "application/json" } }),
    "/api/stream": () => new Response(new ReadableStream({ start: async (c) => { c.enqueue("data: a\\n\\n"); await Bun.sleep(400); c.enqueue("data: b\\n\\n"); c.close(); } }), { headers: { "content-type": "text/event-stream" } }),
  };
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => {
    const { pathname, search } = new URL(request.url);
    asked.push(request.method + " " + request.url.slice(server.url.origin.length));
    return (answers[pathname] ?? (() => Response.json({ path: pathname + search })))();
  } });
  const client = createApiClient(hc, { address: server.url.origin + "/", slower: { "GET /api/slow": 60_000 } });
  const outcome = async (ask) => {
    try { return { ok: (await read(ask())) ?? null }; } catch (error) {
      return { name: error.name, status: error.status, code: error.code, details: error.details, isRefusal: error.isRefusal, again: retry(0, error), third: retry(1, error) };
    }
  };
  const say = (result) => { console.log("RESULT " + JSON.stringify(result)); process.exit(0); };
`;

const requestError = (more: object) => ({
  name: "RequestError",
  isRefusal: false,
  again: false,
  third: false,
  ...more,
});

test("the shared client reads an answer, and gives one kind of error for everything else", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const result = {};
    for (const name of ["notes", "empty", "refused", "broken", "late", "text", "not-json"]) result[name] = await outcome(() => client.api[name].$get());
    result.savedBroken = await outcome(() => client.api.broken.$post({ json: {} }));
    const gone = createApiClient(hc, { address: "http://127.0.0.1:1" });
    result.asRequest = await createApiFetch({ address: "" })(new Request("http://127.0.0.1:1/api/notes", { method: "POST" })).catch(({ mayRepeat }) => mayRepeat);
    result.gone = await outcome(() => gone.api.notes.$get());
    result.saveGone = await outcome(() => gone.api.notes.$post({ json: {} }));
    say(result);`);
  expect(result).toStrictEqual({
    notes: { ok: { items: [1] } },
    empty: { ok: null },
    refused: requestError({
      status: 409,
      code: "conflict",
      details: { left: 1 },
      isRefusal: true,
    }),
    broken: requestError({
      status: 500,
      code: "internal",
      details: { left: 1 },
      again: true,
    }),
    late: requestError({
      status: 504,
      code: "upstream_timeout",
      details: { left: 1 },
    }),
    asRequest: false,
    text: requestError({ status: 502, code: "upstream_error", again: true }),
    "not-json": requestError({ code: "upstream_error", again: true }),
    savedBroken: requestError({
      status: 500,
      code: "internal",
      details: { left: 1 },
    }),
    gone: requestError({ code: "upstream_error", again: true }),
    saveGone: requestError({ code: "upstream_error" }),
  });
});

const partsOf = (id: string) => ({
  ok: { path: `/api/notes/${id}/parts?q=x` },
});

test("an id cannot change which address the shared client asks", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const one = client.api.notes[":id"].parts[":part?"];
    const result = {};
    for (const id of ["a/b", "../admin", "a?b=1", "a#b", "ไทย", "$&", ":part", "%2e%2e", "..", ".", ""]) result[id] = await outcome(() => one.$get({ param: { id, part: undefined }, query: { q: "x" } }));
    result.path = client.api.notes[":id"].$path({ param: { id: "a/b" } });
    result.asked = asked.length;
    say(result);`);
  const refused = {
    name: "RequestError",
    status: 404,
    code: "not_found",
    isRefusal: true,
    again: false,
    third: false,
  };
  expect(result).toStrictEqual({
    "a/b": partsOf("a%2Fb"),
    "../admin": partsOf("..%2Fadmin"),
    "a?b=1": partsOf("a%3Fb%3D1"),
    "a#b": partsOf("a%23b"),
    ไทย: partsOf("%E0%B9%84%E0%B8%97%E0%B8%A2"),
    "$&": partsOf("%24%26"),
    ":part": partsOf("%3Apart"),
    "%2e%2e": partsOf("%252e%252e"),
    "..": refused,
    ".": refused,
    "": refused,
    path: "/api/notes/a%2Fb",
    asked: 8,
  });
});

test("a silent API ends the wait once, a named address may take longer, and a stream has no end", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const timed = async (ask) => { const from = performance.now(); const answer = await outcome(ask); return { ...answer, ms: performance.now() - from }; };
    const result = { read: await timed(() => client.api.silent.$get()), save: await timed(() => client.api.silent.$post({ json: {} })), stalls: await timed(() => client.api.stalls.$get()), slow: await outcome(() => client.api.slow.$get()) };
    const plain = createApiFetch({ address: "", slower: { "GET /api/slow": 60_000 } });
    result.plain = await (await plain(server.url.origin + "/api/slow?a=1")).json();
    result.stream = await (await client.api.stream.$get()).text();
    const leaving = new AbortController();
    const left = outcome(() => client.api.silent.$get({}, { init: { signal: leaving.signal } }));
    leaving.abort();
    result.left = await left;
    result.saves = asked.filter((each) => each === "POST /api/silent").length;
    say(result);`);
  const { ms: readMs, ...readEnd } = result.read;
  const { ms: saveMs, ...saveEnd } = result.save;
  const late = {
    name: "RequestError",
    code: "upstream_timeout",
    isRefusal: false,
    again: false,
    third: false,
  };
  expect([readEnd, saveEnd]).toStrictEqual([late, late]);
  expect(
    readMs >= 145 && saveMs >= 245 && saveMs < 2000,
    `${readMs} ${saveMs}`,
  ).toBe(true);
  expect(result.stalls.code).toBe("upstream_timeout");
  expect(result.slow).toStrictEqual({ ok: { slow: true } });
  expect(result.plain).toStrictEqual({ slow: true });
  expect(result.stream).toBe("data: a\n\ndata: b\n\n");
  expect([result.left.name, result.left.again]).toStrictEqual([
    "AbortError",
    false,
  ]);
  expect(result.saves).toBe(1);
});

test("a finished answer leaves no timer and no listener behind", async () => {
  expect.hasAssertions();
  const from = performance.now();
  const { result } = await run(`${CLIENT}
    const patient = createApiClient(hc, { address: server.url.origin, slower: { "GET /api/notes": 3_000_000 } });
    const { signal } = new AbortController();
    const seen = { added: 0, live: new Set() };
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { seen.added += 1; seen.live.add(all[1]); addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { seen.live.delete(all[1]); removeEventListener.apply(signal, all); };
    await read(patient.api.notes.$get({}, { init: { signal } }));
    await server.stop(true);
    console.log("RESULT " + JSON.stringify({ isWatched: seen.added > 0, left: seen.live.size }));`);
  expect(result).toStrictEqual({ isWatched: true, left: 0 });
  expect(performance.now() - from).toBeLessThan(20_000);
});

const COUNTED = `
  const alive = new Set();
  const { setTimeout: start, clearTimeout: end } = globalThis;
  globalThis.setTimeout = (run, ms) => { const id = start(() => { alive.delete(id); run(); }, ms); alive.add(id); return id; };
  globalThis.clearTimeout = (id) => { alive.delete(id); end(id); };
  const watched = () => {
    const leaving = new AbortController();
    const { signal } = leaving;
    const count = { listeners: 0 };
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { count.listeners += 1; addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { count.listeners -= 1; removeEventListener.apply(signal, all); };
    return { leaving, signal, count };
  };
  const parts = (type, times, pause, ends = true) => () => new Response(new ReadableStream({ start: async (c) => { for (let at = 0; at < times; at += 1) { c.enqueue("part"); await Bun.sleep(pause); } if (ends) c.close(); } }), { headers: { "content-type": type } });
  Object.assign(answers, {
    "/api/small": parts("application/pdf", 1, 0),
    "/api/long": parts("application/pdf", 8, 50),
    "/api/stuck": parts("application/pdf", 1, 0, false),
    "/api/events": parts("text/event-stream", 2, 0),
  });
`;

test("a download may take long, ends when no more bytes come, and leaves nothing behind", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}${COUNTED}
    const result = {};
    for (const name of ["small", "long", "stuck", "events"]) {
      const { signal, count } = watched();
      const answer = await client.api[name].$get({}, { init: { signal } });
      const got = await answer.text().then((text) => text.length, ({ name, code }) => name + " " + code);
      result[name] = [got, alive.size, count.listeners, answer.headers.get("content-type"), answer.url.endsWith(name)];
    }
    const { signal, count } = watched();
    await (await client.api.long.$get({}, { init: { signal } })).body.cancel();
    result.cancelled = [alive.size, count.listeners];
    say(result);`);
  expect(result).toStrictEqual({
    small: [4, 0, 0, "application/pdf", true],
    long: [32, 0, 0, "application/pdf", true],
    stuck: ["RequestError upstream_timeout", 0, 0, "application/pdf", true],
    events: [8, 0, 0, "text/event-stream", true],
    cancelled: [0, 0],
  });
});

test("an answer without a body to follow, as in React Native, stays as it is", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { signal } = new AbortController();
    const live = new Set();
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { live.add(all[1]); addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { live.delete(all[1]); removeEventListener.apply(signal, all); };
    const own = [];
    const { Response: whole } = globalThis;
    const native = createApiClient(hc, { address: server.url.origin, send: async () => { const answer = whole.json({ items: [1] }); Object.defineProperty(answer, "body", { value: undefined }); answer._bodyInit = "{}"; own.push(answer); return answer; } });
    globalThis.Response = class { constructor() { throw new Error("made another answer"); } };
    const answer = await native.api.notes.$get({}, { init: { signal } });
    const afterAnswer = live.size;
    const got = await read(native.api.notes.$get({}, { init: { signal } }));
    globalThis.Response = whole;
    say({ isSame: answer === own[0], got, afterAnswer, listeners: live.size });`);
  expect(result).toStrictEqual({
    isSame: true,
    got: { items: [1] },
    afterAnswer: 0,
    listeners: 0,
  });
});

test("a page or a file is no answer to a read, but text and an empty answer are", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const typed = (type, body = "<p>Sign in</p>") => () => new Response(body, { headers: { "content-type": type } });
    Object.assign(answers, { "/api/moved": () => Response.redirect("/signin", 302), "/signin": typed("text/html; charset=utf-8"), "/api/file": typed("application/pdf"), "/api/csv": typed("text/csv"), "/api/plain": typed("text/plain; charset=utf-8", "words"), "/api/problem": typed("application/problem+json", "{}"), "/api/nothing": () => new Response("") });
    const result = {};
    for (const name of ["moved", "file", "csv", "plain", "problem"]) { const { ok, name: kind, code, status } = await outcome(() => client.api[name].$get()); result[name] = ok ?? [kind, code, status ?? null]; }
    const untyped = createApiClient(hc, { address: server.url.origin, send: async () => new Response(new TextEncoder().encode("words")) });
    const { name: kind, code, status } = await outcome(() => untyped.api.notes.$get());
    result.untyped = [kind, code, status ?? null];
    result.nothing = (await outcome(() => client.api.nothing.$get())).name ?? "fine";
    result.saved = (await read(client.api.file.$post({ json: {} })).catch((error) => error)).mayRepeat;
    say(result);`);
  const refused = ["RequestError", "upstream_error", null];
  expect(result).toStrictEqual({
    moved: refused,
    file: refused,
    csv: refused,
    untyped: refused,
    plain: "words",
    problem: {},
    nothing: "fine",
    saved: false,
  });
});

test("a refusal keeps its status when the rest of the answer breaks off or never comes", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const part = (status, end) => async (_, { signal }) => new Response(new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode('{"error":{"code":"x')); signal.addEventListener("abort", () => c.error(signal.reason)); end(c); } }), { status, headers: { "content-type": "application/json" } });
    const cut = (c) => setTimeout(() => c.error(new TypeError("The connection closed")), 1000);
    const ask = (send, method = "GET") => outcome(() => createApiFetch({ address: "", send })("/api/notes", { method })).then(({ status, code, again }) => [status ?? null, code, again]);
    const silent = () => {};
    say({ signedOut: await ask(part(401, cut)), silent: await ask(part(401, silent)), late: await ask(part(504, cut)), broken: await ask(part(500, cut)), save: await ask(part(409, cut), "POST"), fine: await ask(part(200, cut)) });`);
  expect(result).toStrictEqual({
    signedOut: [401, "unauthenticated", false],
    silent: [401, "unauthenticated", false],
    late: [504, "upstream_timeout", false],
    broken: [500, "internal", true],
    save: [409, "conflict", false],
    fine: [null, "upstream_error", true],
  });
});

const twice = (end: unknown) => [end, end];

test("an error says if no answer came, if it stopped halfway, or if the API refused", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { openDoor } = await import("#/lib/api-door.ts");
    const apiSays = (status, more = {}) => () => Response.json({ error: { code: "upstream_error", message: "No.", ...more } }, { status });
    const half = (status, end) => () => new Response(new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode('{"a":')); end(c); } }), { status, headers: { "content-type": "application/json" } });
    const cut = (c) => { setTimeout(() => c.error(new Error("cut")), 2000); };
    Object.assign(answers, { "/api/refused502": apiSays(502), "/api/refused504": apiSays(504), "/api/odd": apiSays(502, { answer: { a: 1 } }), "/api/imitates": () => Response.json({ error: { code: "conflict", message: "No.", answer: "none" } }, { status: 409, headers: { "x-door-answer": "none" } }), "/api/cut": half(200, cut), "/api/halfway": half(200, () => {}), "/api/cut502": half(502, cut), "/api/page": () => new Response("<p>", { headers: { "content-type": "text/html" } }) });
    const doorTo = (url, more = {}) => Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: openDoor({ apiUrl: () => url, allowed: ["/api/*"], cookies: [], ...more }) }).url.origin;
    const [door, dead] = [doorTo(server.url.origin), doorTo("http://127.0.0.1:1")];
    const end = async (address, name, method = "POST", slower = {}) => read(createApiFetch({ address: "", slower })(address + "/api/" + name, { method })).then(() => "answer", ({ status, code, answer }) => [status ?? null, code, answer ?? null]);
    const direct = server.url.origin;
    const result = { nobody: await end("http://127.0.0.1:1", "notes"), doorAlone: await end(dead, "notes"), doorLate: await end(door, "silent", "POST", { "POST /api/silent": 180_000 }), late: await end(direct, "silent"), body: await (await fetch(dead + "/api/notes")).json().then(({ error }) => [error.code, error.answer]) };
    for (const name of ["refused502", "refused504", "odd", "cut", "halfway", "cut502", "page", "not-json", "notes"]) result[name] = [await end(direct, name), await end(door, name)];
    result.imitates = await end(door, "imitates");
    result.namedImitates = await end(doorTo(server.url.origin, { headersToBrowser: ["x-door-answer"] }), "imitates");
    result.heads = [await end(dead, "notes", "HEAD"), await end(door, "silent", "HEAD", { "GET /api/silent": 180_000 }), await end(door, "refused502", "HEAD")];
    const sends = { aborted: new DOMException("Aborted", "AbortError"), text: "offline" };
    for (const [name, error] of Object.entries(sends)) {
      const send = async () => new Response(new ReadableStream({ pull: (c) => c.error(error) }), { headers: { "content-type": "application/json" } });
      const broken = await createApiFetch({ address: "", send })("/api/notes", { method: "POST" });
      const copy = broken.clone();
      result[name] = await Promise.all([read(Promise.resolve(broken)), copy.text()].map((asking) => asking.catch((failed) => [failed.name, failed.answer, failed.cause === error])));
    }
    result.sendAborts = await read(createApiFetch({ address: "", send: async () => { throw sends.aborted; } })("/api/notes", { method: "POST" })).catch(({ name, answer }) => [name, answer]);
    result.again = [];
    for (const error of [sends.aborted, sends.text, new TypeError("The network failed")]) {
      const inBody = async () => new Response(new ReadableStream({ pull: (c) => c.error(error) }), { headers: { "content-type": "application/json" } });
      const ways = [inBody, ...(error instanceof Error ? [async () => { throw error; }] : [])];
      result.again.push(await Promise.all(ways.map(async (send) => read(createApiFetch({ address: "", send })("/api/notes")).catch((failed) => retry(0, failed)))));
    }
    result.headersAbort = await read(createApiClient(hc, { address: direct, headers: async () => { throw sends.aborted; } }).api.notes.$get()).catch(({ name, answer }) => [name, answer]);
    result.doorCuts = await end(door, "halfway", "POST", { "POST /api/halfway": 60_000 });
    result.doorRefuses = await (await fetch(door + "/other")).json().then(({ error }) => "answer" in error);
    result.raw = await createApiFetch({ address: "" })(direct + "/api/cut").then((answer) => answer.text()).catch(({ name, answer }) => [name, answer]);
    say(result);`);
  const partial = [null, "upstream_error", "partial"];
  expect(result).toStrictEqual({
    nobody: [null, "upstream_error", "none"],
    doorAlone: [502, "upstream_error", "none"],
    doorLate: [504, "upstream_timeout", "none"],
    late: [null, "upstream_timeout", "none"],
    body: ["upstream_error", "none"],
    refused502: twice([502, "upstream_error", null]),
    refused504: twice([504, "upstream_error", null]),
    odd: twice([502, "upstream_error", null]),
    cut: twice(partial),
    halfway: twice([null, "upstream_timeout", "partial"]),
    cut502: twice([502, "upstream_error", "partial"]),
    page: twice([null, "upstream_error", "unreadable"]),
    "not-json": twice([null, "upstream_error", "unreadable"]),
    notes: ["answer", "answer"],
    imitates: [409, "conflict", null],
    namedImitates: [409, "conflict", null],
    heads: [
      [502, "upstream_error", "none"],
      [504, "upstream_timeout", "none"],
      [502, "upstream_error", null],
    ],
    aborted: twice(["RequestError", "partial", true]),
    text: twice(["RequestError", "partial", true]),
    sendAborts: ["RequestError", "none"],
    again: [[false, false], [false], [true, true]],
    headersAbort: ["RequestError", "none"],
    doorCuts: partial,
    doorRefuses: false,
    raw: ["RequestError", "partial"],
  });
});

test("a request that brings its own signal can be stopped with it", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const leaving = new AbortController();
    const send = createApiFetch({ address: "", slower: { "GET /api/silent": 6_000_000 } });
    const asking = send(new Request(server.url.origin + "/api/silent", { signal: leaving.signal })).catch(({ message }) => message);
    await Bun.sleep(30);
    leaving.abort(new Error("left the page"));
    say(await Promise.race([asking, Bun.sleep(3_000_00).then(() => "still waiting")]));`);
  expect(result).toBe("left the page");
});

test("a header that fails or never comes, and an id that cannot be sent, end as a RequestError", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const withHeaders = (headers) => createApiClient(hc, { address: server.url.origin, headers });
    const kindOf = async (ask) => Promise.race([outcome(ask).then(({ name, code, status, again }) => [name, code, status ?? null, again]), Bun.sleep(1000).then(() => "no end")]);
    const moved = { to: "/signin" };
    say({
      failed: await kindOf(() => withHeaders(async () => { throw new Error("no key"); }).api.notes.$get()),
      never: await kindOf(() => withHeaders(() => new Promise(() => {})).api.notes.$post({ json: {} })),
      moved: await read(withHeaders(() => { throw moved; }).api.notes.$get()).catch((error) => error === moved),
      fine: await outcome(() => withHeaders(async () => ({ "x-a": "1" })).api.notes.$get()),
      fixed: await outcome(() => withHeaders({ "x-a": "1" }).api.notes.$get()),
      asked: asked.length,
      id: await kindOf(() => client.api.notes[":id"].$get({ param: { id: "a\\ud800" } })),
    });`);
  const failed = ["RequestError", "upstream_error", null, false];
  expect(result).toStrictEqual({
    failed,
    never: failed,
    moved: true,
    fine: { ok: { items: [1] } },
    fixed: { ok: { items: [1] } },
    asked: 2,
    id: ["RequestError", "not_found", 404, false],
  });
});

test("a stopped request gives the caller's reason at once, or an AbortError on a phone that knows no reason", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const stopped = async (options, path, isOld) => {
      const leaving = new AbortController();
      const own = createApiClient(hc, { address: server.url.origin, ...options });
      const asking = read(own.api[path].$get({}, { init: { signal: leaving.signal } })).then(() => ["answer"], (error) => [error?.name, error?.message]);
      await Bun.sleep(30);
      if (isOld) Object.defineProperty(leaving.signal, "reason", { value: undefined });
      leaving.abort(new Error("left the page"));
      return asking;
    };
    const plain = { send: (_, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")))) };
    const stuck = { headers: () => new Promise(() => {}) };
    say({ headers: await stopped(stuck, "notes"), waiting: await stopped(plain, "silent"), reading: await stopped({}, "stalls"), old: [await stopped(stuck, "notes", true), await stopped(plain, "silent", true), await stopped({}, "stalls", true)].map(([name]) => name) });`);
  const reason = ["Error", "left the page"];
  const old = "AbortError";
  expect(result).toStrictEqual({
    headers: reason,
    waiting: reason,
    reading: reason,
    old: [old, old, old],
  });
});

test("a copy of a refused page can still be stopped, and gives the caller's reason", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const leaving = new AbortController();
    const send = async (_, { signal }) => new Response(new ReadableStream({ start: (c) => { c.enqueue(new Uint8Array([97])); signal.addEventListener("abort", () => c.error(new DOMException("Aborted", "AbortError"))); } }), { headers: { "content-type": "text/html" } });
    const page = await createApiFetch({ address: "", send })("/api/notes", { signal: leaving.signal });
    const copy = page.clone();
    const refused = await outcome(() => page);
    const reading = copy.text().then(() => "answer", ({ message }) => message);
    leaving.abort(new Error("left the page"));
    say({ refused: refused.code, copy: await Promise.race([reading, Bun.sleep(2000).then(() => "still waiting")]) });`);
  expect(result).toStrictEqual({
    refused: "upstream_error",
    copy: "left the page",
  });
});

test("a request that was stopped before it started asks for no headers and is never sent", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const signal = AbortSignal.abort(new Error("left the page"));
    const live = new Set();
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { live.add(all[1]); addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { live.delete(all[1]); removeEventListener.apply(signal, all); };
    const calls = [];
    const send = async () => { calls.push("send"); return Response.json({}); };
    const own = createApiClient(hc, { address: server.url.origin, send, headers: () => { calls.push("headers"); return {}; } });
    const reasons = [];
    for (const asking of [createApiFetch({ address: "", send })("/api/notes", { signal }), own.api.notes.$get({}, { init: { signal } })]) reasons.push(await asking.then(() => "answer", ({ message }) => message));
    await Bun.sleep(50);
    say({ reasons, calls, left: live.size });`);
  expect(result).toStrictEqual({
    reasons: ["left the page", "left the page"],
    calls: [],
    left: 0,
  });
});

test("a request stopped while it waits for headers is not sent when they come", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const calls = [];
    const leaving = new AbortController();
    const slow = createApiClient(hc, { address: server.url.origin, headers: async () => { await Bun.sleep(60); calls.push("headers"); return {}; }, send: async () => { calls.push("send"); return Response.json({}); } });
    const asking = slow.api.notes.$get({}, { init: { signal: leaving.signal } }).catch(({ message }) => message);
    await Bun.sleep(10);
    leaving.abort(new Error("left the page"));
    const reason = await asking;
    await Bun.sleep(100);
    say({ reason, calls });`);
  expect(result).toStrictEqual({ reason: "left the page", calls: ["headers"] });
});

test("a signal of the whole client stops a request at once, unless the request has its own", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const stopped = async (more, own = new AbortController()) => {
      const leaving = new AbortController();
      const stuck = createApiClient(hc, { address: server.url.origin, headers: () => new Promise(() => {}), init: { signal: leaving.signal } });
      const asking = read(stuck.api.notes.$get({}, more?.(own.signal))).catch((error) => error.message);
      await Bun.sleep(10);
      leaving.abort(new Error("left the app"));
      await Bun.sleep(10);
      own.abort(new Error("left the page"));
      return asking;
    };
    const both = createApiClient(hc, { address: server.url.origin, init: { signal: new AbortController().signal } });
    say({ whole: await stopped(), other: await stopped(() => ({ init: { credentials: "include" } })), own: await stopped((signal) => ({ init: { signal } })), answer: await outcome(() => both.api.notes.$get({}, { init: { signal: new AbortController().signal } })) });`);
  expect(result).toStrictEqual({
    whole: "left the app",
    other: "left the app",
    own: "left the page",
    answer: { ok: { items: [1] } },
  });
});

test("a phone's own fetch that streams can be stopped while the answer comes", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const leaving = new AbortController();
    const seen = [];
    const { Response: whole } = globalThis;
    const phone = createApiClient(hc, { address: server.url.origin, slower: { "GET /api/stalls": 6_000_000 }, send: async (input, init) => { init.signal.addEventListener("abort", () => seen.push("stopped")); const answer = await fetch(input, init); globalThis.Response = class {}; return answer; } });
    const answer = await phone.api.stalls.$get({}, { init: { signal: leaving.signal } });
    const reading = read(Promise.resolve(answer)).catch(({ message }) => message);
    await Bun.sleep(20);
    leaving.abort(new Error("left the page"));
    const reason = await Promise.race([reading, Bun.sleep(500).then(() => "still waiting")]);
    globalThis.Response = whole;
    say({ hasBody: answer.body !== undefined, reason, seen });`);
  expect(result).toStrictEqual({
    hasBody: true,
    reason: "left the page",
    seen: ["stopped"],
  });
});

test("an old phone without throwIfAborted still sends headers that it has to wait for", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    delete AbortSignal.prototype.throwIfAborted;
    const got = [];
    const old = createApiClient(hc, { address: server.url.origin, headers: async () => { await Bun.sleep(20); return { "x-ours": "1" }; }, send: (input, init) => { got.push(new Headers(init.headers).get("x-ours")); return fetch(input, init); } });
    say({ answer: await outcome(() => old.api.notes.$get()), got });`);
  expect(result).toStrictEqual({ answer: { ok: { items: [1] } }, got: ["1"] });
});

test("an answer says where it came from after a redirect", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    answers["/api/moved"] = () => Response.redirect("/api/notes", 302);
    const moved = await client.api.moved.$get();
    const direct = await client.api.notes.$get();
    say([moved, direct].map(({ url, redirected }) => [new URL(url).pathname, redirected]));`);
  expect(result).toStrictEqual([
    ["/api/notes", true],
    ["/api/notes", false],
  ]);
});

test("an answer that may have no body is a success, as a browser gives it", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const NO_BODY = [101, 204, 205, 304];
    const { Response: whole } = globalThis;
    globalThis.Response = new Proxy(whole, { construct: (target, [body, init]) => {
      if (body != null && NO_BODY.includes(init?.status)) throw new TypeError("Failed to construct 'Response': Response with null body status cannot have body");
      return Reflect.construct(target, [body, init]);
    } });
    const live = new Set();
    const { signal } = new AbortController();
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { live.add(all[1]); addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { live.delete(all[1]); removeEventListener.apply(signal, all); };
    const result = {};
    for (const status of [204, 205, 304]) {
      const send = async () => { const answer = new whole(null, { status }); const body = new ReadableStream({ start: (c) => c.close() }); return Object.defineProperty(answer, "body", { value: body }); };
      const browser = createApiClient(hc, { address: server.url.origin, send });
      const answer = await browser.api.notes.$delete({}, { init: { signal } });
      result[status] = [answer.status, live.size, await read(browser.api.notes.$delete()).then((data) => data ?? "nothing", ({ code, status: refused }) => [code, refused ?? null])];
    }
    say(result);`);
  expect(result).toStrictEqual({
    204: [204, 0, "nothing"],
    205: [205, 0, "nothing"],
    304: [304, 0, ["invalid_request", 304]],
  });
});

test("an answer and its copy say the same as the one that arrived", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    answers["/api/moved"] = () => Response.redirect("/api/notes", 302);
    const typed = createApiClient(hc, { address: server.url.origin, send: async (...all) => Object.defineProperty(await fetch(...all), "type", { value: "basic" }) });
    const answer = await typed.api.moved.$get();
    const copy = answer.clone();
    const say2 = ({ url, redirected, type, status }) => [new URL(url).pathname, redirected, type, status];
    const again = copy.clone();
    const failed = (await client.api.broken.$get()).clone();
    say({ facts: [answer, copy, again].map(say2), read: [await read(Promise.resolve(copy)), await answer.json(), await again.json()], mayRepeat: await read(Promise.resolve(failed)).catch(({ mayRepeat }) => mayRepeat) });`);
  const facts = ["/api/notes", true, "basic", 200];
  const notes = { items: [1] };
  expect(result).toStrictEqual({
    facts: [facts, facts, facts],
    read: [notes, notes, notes],
    mayRepeat: true,
  });
});

test("a copy of a page is refused at once, and leaves the first answer alone", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    answers["/api/page"] = () => new Response("<p>Sign in</p>", { headers: { "content-type": "text/html" } });
    const page = await client.api.page.$get();
    const refused = await read(Promise.resolve(page.clone())).catch(({ code, cause }) => [code, cause.message]);
    const patient = createApiClient(hc, { address: server.url.origin, slower: { "GET /api/stalls": 6_000_000 } });
    const leaving = new AbortController();
    const first = await patient.api.stalls.$get({}, { init: { signal: leaving.signal } });
    const copy = first.clone();
    copy.body.getReader();
    await read(Promise.resolve(copy)).catch(() => {});
    const reading = first.text().catch(({ message }) => message);
    leaving.abort(new Error("left the page"));
    say({ refused, page: await page.text(), stopped: await Promise.race([reading, Bun.sleep(500).then(() => "still waiting")]) });`);
  expect(result).toStrictEqual({
    refused: ["upstream_error", "This is a page or a file, not data"],
    page: "<p>Sign in</p>",
    stopped: "left the page",
  });
});

test("an answer to HEAD leaves no listener, though a browser gives it a body", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const live = new Set();
    const { signal } = new AbortController();
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { live.add(all[1]); addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { live.delete(all[1]); removeEventListener.apply(signal, all); };
    const send = async () => new Response(new ReadableStream({ start: (c) => c.close() }));
    const answer = await createApiFetch({ address: "", send })("/api/notes", { method: "HEAD", signal });
    say({ left: live.size, text: await answer.text() });`);
  expect(result).toStrictEqual({ left: 0, text: "" });
});

test("a project adds to the query client, but does not change how it asks again", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { QueryCache } = await import("@tanstack/react-query");
    const queryCache = new QueryCache();
    const own = queryClientWith({ queryCache, defaultOptions: { dehydrate: { shouldRedactErrors: () => false }, queries: { staleTime: 1, networkMode: "online", refetchOnReconnect: false }, mutations: { networkMode: "online" } } });
    const { dehydrate, queries, mutations } = own.getDefaultOptions();
    say({ isSameCache: own.getQueryCache() === queryCache, others: Object.keys(dehydrate ?? {}), own: [queries.staleTime, queries.networkMode, queries.refetchOnReconnect, mutations.networkMode], plain: queryClientWith().getDefaultOptions().queries.refetchOnReconnect });`);
  expect(result).toStrictEqual({
    isSameCache: true,
    others: ["shouldRedactErrors"],
    own: [30_000, "offlineFirst", false, "always"],
    plain: true,
  });
});

test("a method in small letters has the same limits", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const small = createApiFetch({ address: "", slower: { "GET /api/slow": 60_000 } });
    const slow = await small(server.url.origin + "/api/slow", { method: "get" }).then(({ status }) => status, ({ code }) => code);
    const gone = await small("http://127.0.0.1:1/api/notes", { method: "get" }).catch(({ mayRepeat }) => mayRepeat);
    say({ slow, gone });`);
  expect(result).toStrictEqual({ slow: 200, gone: true });
});

test("a read that was stopped on purpose keeps its reason and is not repeated", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const stopped = async (name) => {
      const leaving = new AbortController();
      const asking = read(client.api[name].$get({}, { init: { signal: leaving.signal } })).catch((error) => error);
      await Bun.sleep(30);
      leaving.abort(new Error("left the page"));
      const error = await asking;
      return [error.message, error.mayRepeat ?? null];
    };
    say({ waiting: await stopped("silent"), reading: await stopped("stalls") });`);
  expect(result).toStrictEqual({
    waiting: ["left the page", null],
    reading: ["left the page", null],
  });
});

test("an id that is refused rejects the request, so .catch(...) sees it", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const one = client.api.notes[":id"];
    const caught = await one.$get({ param: { id: ".." } }).catch(({ code }) => code);
    const thrown = (() => { try { return one.$path({ param: { id: ".." } }); } catch ({ code }) { return code; } })();
    say({ caught, thrown });`);
  expect(result).toStrictEqual({ caught: "not_found", thrown: "not_found" });
});

test("a failed read is tried once more, and a save ends without that second try", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { QueryObserver, MutationObserver } = await import("@tanstack/react-query");
    const cache = queryClientWith({ defaultOptions: { queries: { gcTime: 5, retry: 9 }, mutations: { gcTime: 5, retry: 9 } } });
    const { queries, mutations } = cache.getDefaultOptions();
    const state = { reads: 0, saves: 0, broken: false };
    const load = () => read((state.reads += 1, state.broken ? client.api.broken : client.api.notes).$get());
    const notes = new QueryObserver(cache, { queryKey: ["notes"], queryFn: load });
    notes.subscribe(() => {});
    await notes.refetch();
    state.broken = true;
    state.reads = 0;
    const alone = await notes.refetch();
    const result = { alone: [state.reads, alone.isError], kept: alone.data, defaults: [queries.networkMode, queries.staleTime, queries.gcTime, mutations.networkMode, mutations.retry, mutations.gcTime] };
    state.reads = 0;
    const save = new MutationObserver(cache, { mutationFn: async () => { state.saves += 1; }, onSuccess: () => cache.invalidateQueries({ queryKey: ["notes"] }) });
    await save.mutate();
    result.saving = [state.reads, state.saves, save.getCurrentResult().status];
    await Bun.sleep(150);
    result.later = state.reads;
    const failing = new MutationObserver(cache, { mutationFn: async () => { state.saves += 1; return read(client.api.broken.$post({ json: {} })); } });
    await failing.mutate().catch(() => {});
    result.failing = state.saves;
    say(result);`);
  expect(result).toStrictEqual({
    alone: [2, true],
    kept: { items: [1] },
    defaults: ["offlineFirst", 30_000, 5, "always", false, 5],
    saving: [1, 1, "success"],
    later: 2,
    failing: 2,
  });
});

test("a save takes the second try from no other list, and waits for every list that can still answer", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { RequestError } = await import("#/lib/request-error.ts");
    const { QueryObserver, MutationObserver } = await import("@tanstack/react-query");
    const cache = queryClientWith({ defaultOptions: { queries: { retryDelay: 20_000 } } });
    const reads = {};
    const show = (name, ms, failing) => {
      reads[name] = 0;
      const list = new QueryObserver(cache, { queryKey: [name], queryFn: async () => {
        const turn = (reads[name] += 1);
        await Bun.sleep(ms);
        if (failing.includes(turn)) throw new RequestError({ code: "upstream_error", mayRepeat: true });
        return turn;
      } });
      list.subscribe(() => {});
      return () => [list.getCurrentResult().status, list.getCurrentResult().data ?? null];
    };
    const failing = show("saved failing", 10, [2]);
    const slow = show("saved slow", 80, []);
    await Bun.sleep(120);
    const isSaved = ({ queryKey: [name] }) => name.startsWith("saved");
    const save = new MutationObserver(cache, { mutationFn: async () => { await Bun.sleep(400); }, onSuccess: async () => cache.invalidateQueries({ predicate: isSaved }) });
    const saving = save.mutate();
    const other = show("other", 10, [1]);
    await Bun.sleep(300);
    const during = [cache.isMutating(), ...other()];
    await saving;
    const atEnd = { failing: failing(), slow: slow() };
    await Bun.sleep(300);
    const later = failing();
    const ways = {};
    for (const way of ["invalidateQueries", "refetchQueries", "resetQueries"]) for (const throwOnError of [false, true]) {
      const list = show(way + throwOnError, 10, [2, 4]);
      await Bun.sleep(40);
      const started = performance.now();
      await cache[way]({ queryKey: [way + throwOnError] }, { throwOnError });
      ways[way + " " + throwOnError] = [performance.now() - started > 150, reads[way + throwOnError]];
    }
    say({ during, atEnd, later, ways });`);
  const ways = { false: [false, 2], true: [true, 3] };
  expect(result).toStrictEqual({
    during: [1, "success", 2],
    atEnd: { failing: ["success", 1], slow: ["success", 2] },
    later: ["success", 3],
    ways: {
      "invalidateQueries false": ways.false,
      "invalidateQueries true": ways.true,
      "refetchQueries false": ways.false,
      "refetchQueries true": ways.true,
      "resetQueries false": ways.false,
      "resetQueries true": ways.true,
    },
  });
});

const OFFLINE = `${CLIENT}
  import { RequestError } from "#/lib/request-error.ts";
  const { QueryObserver, MutationObserver, onlineManager } = await import("@tanstack/react-query");
  const net = { up: true, broken: 0, reads: 0 };
  const set = (up, isKnown = up) => { net.up = up; onlineManager.setOnline(isKnown); };
  const load = async () => {
    net.reads += 1;
    const started = net.up;
    await Bun.sleep(10);
    if (!started || !net.up || net.broken > 0) { net.broken -= 1; throw new RequestError({ code: "upstream_error", mayRepeat: true }); }
    return "notes";
  };
  const notes = { queryKey: ["notes"], queryFn: load };
  const old = [];
  const begin = async ({ broken = 0, up = true, ms = 40 } = {}) => {
    for (const cache of old.splice(0)) { cache.clear(); cache.unmount(); }
    set(up);
    Object.assign(net, { broken, reads: 0 });
    const cache = queryClientWith({ defaultOptions: { queries: { retryDelay: 10_000 } } });
    cache.mount();
    old.push(cache);
    const list = new QueryObserver(cache, notes);
    list.subscribe(() => {});
    await Bun.sleep(ms);
    return { cache, state: () => { const { status, fetchStatus, data } = list.getCurrentResult(); return [status, fetchStatus, data ?? null].join(" "); }, again: () => list.refetch() };
  };
  const save = (cache, drop = () => {}) => {
    const change = new MutationObserver(cache, { mutationFn: async () => { await Bun.sleep(10); }, onSuccess: async () => { const refresh = cache.invalidateQueries({ queryKey: ["notes"] }); drop(); await refresh; } });
    change.mutate().catch(() => {});
    return () => change.getCurrentResult().status;
  };
`;

test("a list that is opened without a connection waits, and loads by itself when it returns", async () => {
  expect.hasAssertions();
  const { result } = await run(`${OFFLINE}
    const { state } = await begin({ up: false, ms: 200 });
    const suspended = queryClientWith();
    suspended.mount();
    const screen = suspended.query(notes).catch(() => "an error that stays");
    await Bun.sleep(50);
    const waiting = state();
    set(true);
    await Bun.sleep(100);
    say({ waiting, back: state(), screen: await screen });`);
  expect(result).toStrictEqual({
    waiting: "pending paused ",
    back: "success idle notes",
    screen: "notes",
  });
});

test("a save ends when the connection drops while the screen refreshes", async () => {
  expect.hasAssertions();
  const { result } = await run(`${OFFLINE}
    const result = {};
    const drop = () => set(false);
    const ends = async (name, { cache, state }, during) => { const status = save(cache, during); await Bun.sleep(300); result[name] = [status(), state()]; };
    await ends("refresh", await begin(), drop);
    const used = await begin({ broken: 1, ms: 200 });
    result.reads = net.reads;
    await ends("retryUsed", used, drop);
    const waiting = await begin();
    net.broken = 1;
    void waiting.again();
    await Bun.sleep(30);
    await ends("retryWaits", waiting, drop);
    const paused = await begin();
    net.broken = 1;
    void paused.again();
    await Bun.sleep(30);
    set(true, false);
    await Bun.sleep(150);
    result.paused = paused.state();
    await ends("alreadyPaused", paused);
    const empty = await begin({ broken: 1, ms: 30 });
    set(true, false);
    await Bun.sleep(150);
    await ends("emptyPaused", empty);
    say(result);`);
  const kept = ["success", "success paused notes"];
  expect(result).toStrictEqual({
    refresh: kept,
    reads: 2,
    retryUsed: kept,
    retryWaits: kept,
    paused: "success paused notes",
    alreadyPaused: ["success", "success idle notes"],
    emptyPaused: ["success", "success idle notes"],
  });
});

test("a save that joins the first retry of an empty list ends without a connection, and the list loads later", async () => {
  expect.hasAssertions();
  const { result } = await run(`${OFFLINE}
    const { cache, state } = await begin({ broken: 1, ms: 30 });
    const status = save(cache, () => set(false));
    await Bun.sleep(300);
    const gone = [status(), state()];
    set(true);
    await Bun.sleep(100);
    say({ gone, back: [status(), state()] });`);
  expect(result).toStrictEqual({
    gone: ["success", "pending paused "],
    back: ["success", "success idle notes"],
  });
});

test("a save ends without a connection when its list asks another query, and leaves no listener", async () => {
  expect.hasAssertions();
  const { result } = await run(`${OFFLINE}
    const saveWith = async (isUp) => {
      const { cache } = await begin();
      const session = { queryKey: ["session"], queryFn: load, staleTime: 0 };
      const list = new QueryObserver(cache, { queryKey: ["mine"], queryFn: async ({ client }) => client.query(session) });
      list.subscribe(() => {});
      await Bun.sleep(40);
      const listeners = cache.getQueryCache().listeners.size;
      net.broken = 1;
      const change = new MutationObserver(cache, { mutationFn: async () => {}, onSuccess: async () => { const refresh = cache.invalidateQueries({ queryKey: ["mine"] }); set(isUp); await refresh; } });
      change.mutate().catch(() => {});
      await Bun.sleep(60);
      const early = change.getCurrentResult().status;
      await Bun.sleep(200);
      const later = change.getCurrentResult().status;
      set(true);
      await Bun.sleep(150);
      const { status, fetchStatus } = list.getCurrentResult();
      return [early, later, status, fetchStatus, cache.getQueryCache().listeners.size - listeners];
    };
    say({ gone: await saveWith(false), up: await saveWith(true) });`);
  expect(result).toStrictEqual({
    gone: ["success", "success", "success", "idle", 0],
    up: ["success", "success", "success", "idle", 0],
  });
});

test("a refresh of many lists is quick, and tells the screen once", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { QueryObserver, notifyManager } = await import("@tanstack/react-query");
    const cache = queryClientWith();
    for (let at = 0; at < 400; at += 1) new QueryObserver(cache, { queryKey: ["list", at], queryFn: async () => at }).subscribe(notifyManager.batchCalls(() => {}));
    await Bun.sleep(100);
    const told = { count: 0 };
    notifyManager.setScheduler((run) => { told.count += 1; setTimeout(run, 0); });
    void cache.refetchQueries();
    const batches = told.count;
    await Bun.sleep(100);
    const started = process.cpuUsage();
    await cache.invalidateQueries();
    const { user, system } = process.cpuUsage(started);
    say({ batches, isQuick: user + system < 1_000_000 });`);
  expect(result).toStrictEqual({ batches: 1, isQuick: true });
});

test("a save does not wait for the second try of an empty list, but asks anew", async () => {
  expect.hasAssertions();
  const { result } = await run(`${OFFLINE}
    const { cache, state } = await begin({ broken: 1, ms: 30 });
    const status = save(cache);
    await Bun.sleep(50);
    const early = [status(), state()];
    await Bun.sleep(200);
    say({ early, later: state() });`);
  expect(result).toStrictEqual({
    early: ["success", "success idle notes"],
    later: "success idle notes",
  });
});

const SAVES = `${CLIENT}
  const { RequestError } = await import("#/lib/request-error.ts");
  const { QueryObserver, MutationObserver, onlineManager, focusManager } = await import("@tanstack/react-query");
  const make = ({ readMs = 60 } = {}) => {
    const cache = queryClientWith({ defaultOptions: { queries: { retryDelay: 30_000 } } });
    cache.mount();
    const api = { list: ["old"], reads: 0, failing: [] };
    const query = { queryKey: ["notes"], queryFn: async () => {
      const turn = (api.reads += 1);
      const answer = [...api.list];
      await Bun.sleep(readMs);
      if (api.failing.includes(turn)) throw new RequestError({ code: "upstream_error", mayRepeat: true });
      return answer;
    } };
    const list = new QueryObserver(cache, query);
    list.subscribe(() => {});
    const shown = () => (list.getCurrentResult().data ?? []).join();
    const ends = {};
    const save = async (name, { ms = 10, byHand = false, refreshes = true, fails = false, inEnd = false, scope } = {}) => {
      const filter = { queryKey: ["notes"] };
      const change = async () => { await cache.cancelQueries(filter); const before = cache.getQueryData(["notes"]); cache.setQueriesData(filter, (old) => [...(old ?? []), name + "?"]); return before; };
      const refresh = async () => (refreshes ? cache.invalidateQueries(filter) : undefined);
      await new MutationObserver(cache, {
        scope,
        mutationFn: async () => { await Bun.sleep(ms); if (fails) throw new Error("no"); api.list.push(name); },
        onMutate: async () => (byHand && !inEnd ? change() : undefined),
        onSuccess: async () => { if (byHand && inEnd) await change(); await refresh(); },
        onError: (error, asked, before) => { cache.setQueryData(["notes"], before); if (refreshes) void refresh(); },
      }).mutate().catch(() => {});
      ends[name] = shown();
    };
    const byHand = async (name) => { await cache.cancelQueries({ queryKey: ["notes"] }); cache.setQueryData(["notes"], [name]); };
    return { cache, api, query, list, save, shown, ends, byHand };
  };
  const inTime = async (work) => Promise.race([work.then(() => "ended", ({ message }) => message), Bun.sleep(1500).then(() => "busy")]);
  const refused = () => { throw new RequestError({ code: "upstream_error", mayRepeat: true }); };
`;

test("a save waits for the newer load when the next save changes the list by hand", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const result = {};
    const ways = { refreshes: {}, leavesIt: { refreshes: false }, isRefused: { fails: true }, isRefusedAndLeavesIt: { fails: true, refreshes: false }, changesAtTheEnd: { inEnd: true, ms: 20 }, isSlow: { ms: 400 } };
    await Promise.all(Object.entries(ways).map(async ([name, options]) => {
      const { save, ends, shown } = make();
      await Bun.sleep(100);
      const first = save("a");
      await Bun.sleep(30);
      const second = save("b", { byHand: true, ...options });
      await Promise.all([first, second]);
      await Bun.sleep(100);
      result[name] = [ends.a, shown()];
    }));
    const { save, ends, shown } = make();
    await Bun.sleep(100);
    const all = [];
    for (const name of ["a", "b", "c"]) { all.push(save(name, { byHand: true })); await Bun.sleep(25); }
    await Promise.all(all);
    say({ result, three: ends, shown: shown() });`);
  const both = "old,a,b";
  expect(result).toStrictEqual({
    result: {
      refreshes: [both, both],
      leavesIt: [both, both],
      isRefused: ["old,a", "old,a"],
      isRefusedAndLeavesIt: ["old,a", "old,a"],
      changesAtTheEnd: [both, both],
      isSlow: [both, both],
    },
    three: { a: "old,a,b,c", b: "old,a,b,c", c: "old,a,b,c" },
    shown: "old,a,b,c",
  });
});

test("a save waits for its own list while another read has no connection, and ends when its own list has none", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { cache, api, save, ends } = make();
    const other = new QueryObserver(cache, { queryKey: ["other"], queryFn: async () => { throw new RequestError({ code: "upstream_error", mayRepeat: true }); }, retryDelay: 0 });
    onlineManager.setOnline(false);
    other.subscribe(() => {});
    await Bun.sleep(100);
    const paused = other.getCurrentResult().fetchStatus;
    await save("a");
    const nested = new QueryObserver(cache, { queryKey: ["nested"], queryFn: async ({ client }) => client.query({ queryKey: ["session"], queryFn: async () => { if (!onlineManager.isOnline()) throw new RequestError({ code: "upstream_error", mayRepeat: true }); return "me"; }, staleTime: 0 }) });
    nested.subscribe(() => {});
    await Bun.sleep(50);
    const ended = await Promise.race([cache.invalidateQueries({ queryKey: ["nested"] }).then(() => "ended"), Bun.sleep(1500).then(() => "busy")]);
    api.failing = [api.reads + 1];
    const failed = await Promise.race([save("b").then(() => "ended"), Bun.sleep(1500).then(() => "busy")]);
    say({ paused, a: ends.a, ended, failed });`);
  expect(result).toStrictEqual({
    paused: "paused",
    a: "old,a",
    ended: "ended",
    failed: "ended",
  });
});

test("a list that was loading when a save came never shows what it was before", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { api, save, shown, query, cache } = make();
    const page = cache.query(query);
    api.failing = [2, 3];
    await Bun.sleep(10);
    const seen = [];
    cache.getQueryCache().subscribe(() => seen.push(shown()));
    await save("a", { ms: 5 });
    await Bun.sleep(500);
    const failed = shown();
    api.failing = [];
    await cache.invalidateQueries();
    say({ failed, isOldSeen: seen.includes("old"), shown: shown(), page: await page.then(() => "read", ({ code }) => code) });`);
  expect(result).toStrictEqual({
    failed: "",
    isOldSeen: false,
    shown: "old,a",
    page: "upstream_error",
  });
});

test("a save does not wait for a read that it does not ask for, for a save that waits for it, or for an older one", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const queue = make();
    const upload = make();
    const inside = make();
    await Bun.sleep(100);
    const scope = { id: "notes" };
    const first = queue.save("a", { scope });
    await Bun.sleep(30);
    void queue.save("b", { byHand: true, scope });
    const scoped = [await inTime(first), queue.ends.a];
    void upload.save("photo", { ms: 3000, refreshes: false });
    const second = upload.save("a");
    await Bun.sleep(30);
    void upload.save("b", { byHand: true, refreshes: false });
    const older = [await inTime(second), upload.ends.a];
    const own = new MutationObserver(inside.cache, { mutationFn: async () => { inside.api.list.push("a"); await inside.cache.invalidateQueries(); } }).mutate();
    await Bun.sleep(20);
    void inside.save("b", { byHand: true, refreshes: false });
    const within = [await inTime(own), inside.shown()];
    const { cache } = make();
    let isDown = false;
    const queryFn = async () => (isDown ? refused() : "read");
    const closed = new QueryObserver(cache, { queryKey: ["closed"], queryFn, enabled: false, retryDelay: 0 });
    const fixed = new QueryObserver(cache, { queryKey: ["fixed"], queryFn, staleTime: "static", retryDelay: 0 });
    for (const each of [closed, fixed]) { each.subscribe(() => {}); await each.refetch(); }
    isDown = true;
    onlineManager.setOnline(false);
    for (const each of [closed, fixed]) void each.refetch();
    await Bun.sleep(100);
    const paused = [closed, fixed].map((each) => each.getCurrentResult().fetchStatus);
    const skipped = [await inTime(cache.refetchQueries({ queryKey: ["closed"] })), await inTime(Promise.all([cache.invalidateQueries({ queryKey: ["closed"], refetchType: "all" }), cache.invalidateQueries({ queryKey: ["fixed"] })]))];
    onlineManager.setOnline(true);
    const started = make();
    let saved = "old";
    const shut = new QueryObserver(started.cache, { queryKey: ["shut"], queryFn: async () => { const answer = saved; await Bun.sleep(50); return answer; }, enabled: false });
    shut.subscribe(() => {});
    await shut.refetch();
    void shut.refetch();
    await Bun.sleep(10);
    saved = "new";
    await started.cache.invalidateQueries({ queryKey: ["shut"], refetchType: "all" });
    await Bun.sleep(100);
    const anew = shut.getCurrentResult().data;
    const never = { queryKey: ["never"], queryFn: async () => { await Bun.sleep(200); return 1; } };
    void started.cache.query(never).catch(() => {});
    const unseen = started.cache.invalidateQueries({ queryKey: ["never"], refetchType: "all" });
    void started.save("b", { refreshes: false });
    await Bun.sleep(5);
    void started.cache.cancelQueries({ queryKey: ["never"] });
    say({ scoped, older, within, paused, skipped, anew, unseen: await inTime(unseen) });`);
  expect(result).toStrictEqual({
    scoped: ["ended", "old,a"],
    older: ["ended", "old,a,b"],
    within: ["ended", "old,a,b"],
    paused: ["paused", "paused"],
    skipped: ["ended", "ended"],
    anew: "new",
    unseen: "ended",
  });
});

test("a save works with lists that ask each other, and forgets a query that has answered", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { cache } = make();
    const reads = { queryKey: ["one"], queryFn: async ({ client }) => client.query({ ...other, staleTime: 0 }) };
    const other = { queryKey: ["two"], queryFn: async ({ client }) => { void client.query({ ...reads, staleTime: 0 }).catch(() => {}); await Bun.sleep(20); return "two"; } };
    cache.setQueryData(["one"], "first");
    const one = new QueryObserver(cache, { ...reads, staleTime: 0 });
    one.subscribe(() => {});
    await Bun.sleep(100);
    const circle = await inTime(cache.invalidateQueries({ queryKey: ["one"] }));
    let saved = "old";
    let isDown = false;
    const session = { queryKey: ["session"], queryFn: async () => (isDown ? refused() : "me"), staleTime: 0 };
    const list = new QueryObserver(cache, { queryKey: ["mine"], queryFn: async ({ client }) => { await client.query(session); const answer = saved; await Bun.sleep(150); return answer; } });
    list.subscribe(() => {});
    await Bun.sleep(300);
    saved = "new";
    const work = cache.invalidateQueries({ queryKey: ["mine"] });
    await Bun.sleep(50);
    isDown = true;
    void cache.query(session).catch(() => {});
    await work;
    say({ circle, mine: list.getCurrentResult().data });`);
  expect(result).toStrictEqual({ circle: "ended", mine: "new" });
});

test("a refresh asks the list's own function, and loading more pages does not end a save", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { hydrate, InfiniteQueryObserver } = await import("@tanstack/react-query");
    const cache = queryClientWith({ defaultOptions: { queries: { queryFn: () => "the usual function" } } });
    const own = new QueryObserver(cache, { queryKey: ["own"], queryFn: async () => { await Bun.sleep(30); return "its own"; } });
    own.subscribe(() => {});
    cache.getQueryData(["own"]);
    await cache.invalidateQueries();
    const start = { queryKey: ["sent"], queryHash: '["sent"]', dehydratedAt: Date.now(), promise: new Promise(() => {}), state: { data: undefined, dataUpdateCount: 0, dataUpdatedAt: 0, error: null, errorUpdateCount: 0, errorUpdatedAt: 0, fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null, isInvalidated: false, status: "pending", fetchStatus: "idle" } };
    hydrate(cache, { queries: [start], mutations: [] });
    void cache.query({ queryKey: ["sent"], queryFn: () => "its own" }).catch(() => {});
    cache.getQueryData(["sent"]);
    await cache.invalidateQueries({ queryKey: ["sent"], refetchType: "all" });
    let saved = "old";
    const pages = new InfiniteQueryObserver(cache, { queryKey: ["pages"], initialPageParam: 0, getNextPageParam: (last, all) => all.length, queryFn: async ({ pageParam }) => { const answer = pageParam + saved; await Bun.sleep(40); return answer; } });
    pages.subscribe(() => {});
    await Bun.sleep(100);
    saved = "new";
    const work = cache.invalidateQueries({ queryKey: ["pages"] });
    await Bun.sleep(10);
    void pages.fetchNextPage();
    const ended = await inTime(work);
    say({ own: own.getCurrentResult().data, sent: cache.getQueryData(["sent"]), ended, pages: pages.getCurrentResult().data.pages });`);
  expect(result).toStrictEqual({
    own: "its own",
    sent: "its own",
    ended: "ended",
    pages: ["0new", "1new"],
  });
});

test("a save ends after 30 seconds or when its list closes, and asks anew instead of waiting for a second try", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const now = Date.now;
    let later = 0;
    Date.now = () => now() + later;
    const slow = make();
    const stopped = make();
    const offline = make({ readMs: 60 });
    const closing = make();
    const again = make();
    await Bun.sleep(100);
    const waits = [slow, stopped].map(({ save }) => save("a"));
    await Bun.sleep(30);
    for (const { save } of [slow, stopped]) void save("b", { byHand: true, ms: 4000 });
    await Bun.sleep(100);
    const early = [slow.ends.a, stopped.ends.a];
    const reads = stopped.api.reads;
    later = 31_000;
    while (stopped.api.reads === reads) await Bun.sleep(1);
    await stopped.byHand("by hand");
    const late = [await inTime(waits[0]), slow.ends.a, await inTime(waits[1]), stopped.ends.a, stopped.api.reads - reads];
    const observer = new QueryObserver(closing.cache, { queryKey: ["closing"], queryFn: async () => { await Bun.sleep(closing.isSlow ? 3000 : 1); return 1; } });
    const close = observer.subscribe(() => {});
    await Bun.sleep(50);
    closing.isSlow = true;
    const closed = closing.cache.invalidateQueries({ queryKey: ["closing"] });
    await Bun.sleep(20);
    close();
    const hidden = await inTime(closed);
    again.api.failing = [again.api.reads + 1];
    void again.cache.invalidateQueries();
    await Bun.sleep(100);
    await again.save("a");
    const other = new QueryObserver(offline.cache, { queryKey: ["other"], queryFn: refused, retryDelay: 0 });
    onlineManager.setOnline(false);
    other.subscribe(() => {});
    const long = new QueryObserver(offline.cache, { queryKey: ["long"], queryFn: async () => { await Bun.sleep(offline.isSlow ? 3000 : 1); return 1; } });
    long.subscribe(() => {});
    await Bun.sleep(100);
    offline.isSlow = true;
    const work = offline.cache.invalidateQueries({ queryKey: ["long"] });
    const isBusy = await Promise.race([work.then(() => false), Bun.sleep(100).then(() => true)]);
    later = 62_000;
    say({ early, late, hidden, again: again.ends.a, isBusy, paused: await inTime(work) });`);
  expect(result).toStrictEqual({
    early: [null, null],
    late: ["ended", "old,a", "ended", "by hand", 1],
    hidden: "ended",
    again: "old,a",
    isBusy: true,
    paused: "ended",
  });
});

test("a save reads again what a loading list takes from the cache, counts no older failure, and ends when its read is dropped", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { cache } = make();
    let rate = "old";
    const rates = { queryKey: ["rates"], queryFn: async () => { await Bun.sleep(10); return rate; }, staleTime: 60_000 };
    await cache.query(rates);
    const list = new QueryObserver(cache, { queryKey: ["priced"], queryFn: async ({ client }) => { const got = await client.query(rates); await Bun.sleep(30); return got; } });
    list.subscribe(() => {});
    await Bun.sleep(5);
    rate = "new";
    await cache.invalidateQueries();
    const priced = list.getCurrentResult().data;
    const failed = make();
    await Bun.sleep(100);
    failed.api.failing = [2, 3];
    await failed.cache.invalidateQueries();
    await Bun.sleep(700);
    const before = failed.list.getCurrentResult().status;
    const first = failed.save("a");
    await Bun.sleep(30);
    await Promise.all([first, failed.save("b", { byHand: true })]);
    const dropped = make({ readMs: 3000 });
    const work = dropped.cache.invalidateQueries();
    await Bun.sleep(20);
    void dropped.cache.cancelQueries({}, { silent: true, revert: false });
    say({ priced, before, a: failed.ends.a, dropped: await inTime(work) });`);
  expect(result).toStrictEqual({
    priced: "new",
    before: "error",
    a: "old,a,b",
    dropped: "ended",
  });
});

test("a save outlasts a query that already answered, an older save that stops its read, and pages that fail to load", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { InfiniteQueryObserver } = await import("@tanstack/react-query");
    const stored = {};
    for (const name of ["query", "ensureQueryData"]) {
      const { cache } = make();
      let saved = "old";
      let isDown = false;
      const session = { queryKey: ["session"], queryFn: async () => (isDown ? refused() : "me") };
      const list = new QueryObserver(cache, { queryKey: ["mine"], queryFn: async ({ client }) => { await client[name](session); const answer = saved; await Bun.sleep(40); return answer; } });
      list.subscribe(() => {});
      await Bun.sleep(100);
      isDown = true;
      void cache.refetchQueries({ queryKey: ["session"], type: "all" });
      await Bun.sleep(30);
      saved = "new";
      await cache.invalidateQueries({ queryKey: ["mine"] });
      stored[name] = list.getCurrentResult().data;
    }
    const { save, ends } = make();
    await Bun.sleep(100);
    const older = save("b", { byHand: true, inEnd: true, refreshes: false, ms: 50 });
    await Promise.all([save("a", { ms: 20 }), older]);
    const pages = {};
    for (const mayRepeat of [false, true]) {
      const { cache } = make();
      let saved = "old";
      let isDown = false;
      const list = new InfiniteQueryObserver(cache, { queryKey: ["pages"], retryDelay: 10, initialPageParam: 0, getNextPageParam: (last, all) => all.length, queryFn: async ({ pageParam }) => { const answer = pageParam + saved; await Bun.sleep(40); if (isDown && pageParam > 0) throw new RequestError({ code: "upstream_error", mayRepeat }); return answer; } });
      list.subscribe(() => {});
      await Bun.sleep(100);
      saved = "new";
      isDown = true;
      const work = cache.invalidateQueries({ queryKey: ["pages"] });
      await Bun.sleep(10);
      void list.fetchNextPage();
      pages[String(mayRepeat)] = [await inTime(work), list.getCurrentResult().data.pages.join()];
    }
    const { cache } = make();
    const list = new InfiniteQueryObserver(cache, { queryKey: ["pages"], initialPageParam: 0, getNextPageParam: (last, all) => all.length, queryFn: async ({ pageParam }) => { await Bun.sleep(30); return pageParam + "read"; } });
    list.subscribe(() => {});
    await Bun.sleep(60);
    await list.fetchNextPage();
    const work = cache.invalidateQueries({ queryKey: ["pages"] });
    await Bun.sleep(10);
    await cache.cancelQueries({ queryKey: ["pages"] });
    cache.setQueryData(["pages"], (old) => ({ ...old, pages: ["mine", "mine"] }));
    await work;
    await Bun.sleep(150);
    say({ stored, older: ends.a, pages, stopped: list.getCurrentResult().data.pages.join() });`);
  expect(result).toStrictEqual({
    stored: { query: "new", ensureQueryData: "new" },
    older: "old,a,b",
    pages: { false: ["ended", "0new"], true: ["ended", "0new"] },
    stopped: "mine,mine",
  });
});

test("a save keeps what an app writes during the repeated read, asks again after 30 seconds, and lets no old page count as fresh", async () => {
  expect.hasAssertions();
  const { result } = await run(`${SAVES}
    const { InfiniteQueryObserver } = await import("@tanstack/react-query");
    const book = async () => {
      const { cache } = make();
      const api = { reads: 0, isDown: false };
      const list = new InfiniteQueryObserver(cache, { queryKey: ["pages"], initialPageParam: 0, getNextPageParam: (last, all) => all.length, queryFn: async ({ pageParam }) => { api.reads += 1; await Bun.sleep(30); if (api.isDown) throw new Error("down"); return pageParam + "read"; } });
      list.subscribe(() => {});
      await Bun.sleep(60);
      return { cache, api, list };
    };
    const repeated = {};
    for (const writes of [true, false]) {
      const { cache, api, list } = await book();
      const work = cache.invalidateQueries({ queryKey: ["pages"] });
      await Bun.sleep(10);
      await list.fetchNextPage();
      const { reads } = api;
      while (api.reads === reads) await Bun.sleep(1);
      await cache.cancelQueries({ queryKey: ["pages"] });
      if (writes) cache.setQueryData(["pages"], (old) => ({ ...old, pages: ["mine", "mine"] }));
      const end = await inTime(work);
      await Bun.sleep(150);
      const { data, isStale } = list.getCurrentResult();
      repeated[writes ? "written" : "stopped"] = [end, data.pages.join(), isStale];
    }
    const { cache, api, list } = await book();
    await list.fetchNextPage();
    const isFresh = !list.getCurrentResult().isStale;
    api.isDown = true;
    await cache.invalidateQueries({ queryKey: ["pages"] });
    api.isDown = false;
    await list.fetchNextPage();
    const isOld = list.getCurrentResult().isStale;
    const more = list.fetchNextPage();
    await Bun.sleep(10);
    cache.setQueryData(["pages"], (old) => ({ ...old }));
    await more;
    const isStillOld = list.getCurrentResult().isStale;
    await list.refetch();
    const isReadAgain = !list.getCurrentResult().isStale;
    const now = Date.now;
    let later = 0;
    Date.now = () => now() + later;
    const notes = make();
    await Bun.sleep(100);
    const first = notes.save("a");
    await Bun.sleep(30);
    const { reads } = notes.api;
    void notes.save("b", { byHand: true, refreshes: false });
    while (notes.api.reads === reads) await Bun.sleep(1);
    void notes.save("c", { byHand: true, ms: 4000 });
    await Bun.sleep(150);
    const early = notes.ends.a ?? null;
    later = 31_000;
    say({ repeated, isFresh, isOld, isStillOld, isReadAgain, early, end: await inTime(first), a: notes.ends.a });`);
  expect(result).toStrictEqual({
    repeated: {
      written: ["ended", "mine,mine", false],
      stopped: ["ended", "0read,1read", true],
    },
    isFresh: true,
    isOld: true,
    isStillOld: true,
    isReadAgain: true,
    early: null,
    end: "ended",
    a: "old,a,b",
  });
});

const FIRST_LOAD = `${CLIENT}
  const { QueryObserver, MutationObserver, onlineManager } = await import("@tanstack/react-query");
  const { RequestError } = await import("#/lib/request-error.ts");
  const begin = ({ failing = 0, ms = 60 } = {}) => {
    const cache = queryClientWith({ defaultOptions: { queries: { retryDelay: 10 } } });
    cache.mount();
    const api = { saved: 1, reads: 0, cancelled: 0 };
    const query = { queryKey: ["notes"], queryFn: async ({ signal }) => {
      api.reads += 1;
      const isFailing = api.reads <= failing;
      const answer = api.saved;
      signal.addEventListener("abort", () => { api.cancelled += 1; });
      await Bun.sleep(ms);
      if (isFailing) throw new RequestError({ code: "upstream_error", mayRepeat: true });
      return answer;
    } };
    const save = () => new MutationObserver(cache, { mutationFn: async () => { api.saved += 1; }, onSuccess: async () => cache.invalidateQueries({ queryKey: ["notes"] }) }).mutate();
    const show = () => { const list = new QueryObserver(cache, query); list.subscribe(() => {}); return () => list.getCurrentResult().data ?? null; };
    return { api, cache, query, save, show };
  };
`;

test("a save during the first load of a list ends when the screen shows what was saved", async () => {
  expect.hasAssertions();
  const { result } = await run(`${FIRST_LOAD}
    const saved = async (options, count = 1) => {
      const { api, save, show } = begin(options);
      const shown = show();
      await Bun.sleep(20);
      await Promise.all(Array.from({ length: count }, save));
      const atEnd = shown();
      await Bun.sleep(400);
      return { atEnd, shown: shown(), saved: api.saved, reads: api.reads, cancelled: api.cancelled };
    };
    say({ once: await saved(), failed: await saved({ failing: 1 }), broken: await saved({ failing: 9 }), three: await saved({}, 3) });`);
  expect(result).toStrictEqual({
    once: { atEnd: 2, shown: 2, saved: 2, reads: 2, cancelled: 1 },
    failed: { atEnd: 2, shown: 2, saved: 2, reads: 2, cancelled: 1 },
    broken: { atEnd: null, shown: null, saved: 2, reads: 3, cancelled: 1 },
    three: { atEnd: 4, shown: 4, saved: 4, reads: 4, cancelled: 3 },
  });
});

test("a page that waits for the first load gets what was saved meanwhile", async () => {
  expect.hasAssertions();
  const { result } = await run(`${FIRST_LOAD}
    const { api, cache, query, save, show } = begin();
    const page = cache.query(query).then((data) => data, ({ name }) => name);
    await Bun.sleep(20);
    const started = performance.now();
    await save();
    const isBusy = performance.now() - started > 30;
    const first = await page;
    const shown = show();
    await Bun.sleep(150);
    const both = begin();
    const waiting = both.cache.query(both.query).then((data) => data, ({ name }) => name);
    const list = both.show();
    await Bun.sleep(20);
    await both.save();
    say({ isBusy, first, shown: shown(), cancelled: api.cancelled, waiting: await waiting, list: list(), reads: both.api.reads });`);
  expect(result).toStrictEqual({
    isBusy: false,
    first: 2,
    shown: 2,
    cancelled: 1,
    waiting: 2,
    list: 2,
    reads: 2,
  });
});

test("a first load that is stopped on purpose after a save stays stopped, so what the app wrote stays", async () => {
  expect.hasAssertions();
  const { result } = await run(`${FIRST_LOAD}
    const { api, cache, save, show } = begin();
    const shown = show();
    await Bun.sleep(20);
    const saving = save();
    await Bun.sleep(5);
    await cache.cancelQueries({ queryKey: ["notes"] });
    cache.setQueryData(["notes"], "written by the app");
    const ended = await Promise.race([saving.then(() => "saved"), Bun.sleep(300).then(() => "busy")]);
    await Bun.sleep(150);
    say({ ended, shown: shown(), reads: api.reads });`);
  expect(result).toStrictEqual({
    ended: "saved",
    shown: "written by the app",
    reads: 2,
  });
});

test("a list that closes while it loads shows what was saved when it opens again", async () => {
  expect.hasAssertions();
  const { result } = await run(`${FIRST_LOAD}
    const open = (cache, query) => { const list = new QueryObserver(cache, query); const close = list.subscribe(() => {}); return { close, shown: () => list.getCurrentResult().data ?? null }; };
    const plain = (api) => ({ queryKey: ["notes"], queryFn: async () => { api.reads += 1; const answer = api.saved; await Bun.sleep(60); return answer; } });
    const second = begin();
    const notes = plain(second.api);
    const list = open(second.cache, notes);
    await Bun.sleep(20);
    const saving = second.save();
    await Bun.sleep(70);
    list.close();
    await second.save();
    await saving;
    await Bun.sleep(100);
    const again = open(second.cache, notes);
    await Bun.sleep(100);
    const first = begin();
    const early = open(first.cache, first.query);
    await Bun.sleep(20);
    const busy = first.save();
    await Bun.sleep(5);
    early.close();
    const late = open(first.cache, first.query);
    await busy;
    say({ saved: second.api.saved, shown: again.shown(), reopened: late.shown() });`);
  expect(result).toStrictEqual({ saved: 3, shown: 3, reopened: 2 });
});

test("a refresh starts every running read anew, whether it asks for it or not", async () => {
  expect.hasAssertions();
  const { result } = await run(`${FIRST_LOAD}
    const ways = {};
    for (const isShown of [true, false]) for (const refetchType of ["active", "inactive", "all", "none"]) {
      const { api, cache, query, show } = begin();
      if (isShown) show(); else cache.query(query).catch(() => {});
      await Bun.sleep(20);
      await cache.invalidateQueries({ queryKey: ["notes"], refetchType });
      const readsAtEnd = api.reads;
      await Bun.sleep(150);
      ways[(isShown ? "shown " : "hidden ") + refetchType] = [readsAtEnd, api.reads];
    }
    const { cache, query } = begin({ failing: 9 });
    cache.query(query).catch(() => {});
    await Bun.sleep(20);
    const failed = await cache.invalidateQueries({ refetchType: "all" }, { throwOnError: true }).then(() => "refreshed", ({ code }) => code);
    say({ ways, failed });`);
  expect(result).toStrictEqual({
    ways: {
      "shown active": [2, 2],
      "shown inactive": [2, 2],
      "shown all": [2, 2],
      "shown none": [2, 2],
      "hidden active": [2, 2],
      "hidden inactive": [2, 2],
      "hidden all": [2, 2],
      "hidden none": [2, 2],
    },
    failed: "upstream_error",
  });
});

test("a save during a first load that has no connection ends, and the list loads later", async () => {
  expect.hasAssertions();
  const { result } = await run(`${FIRST_LOAD}
    const { api, save, show } = begin({ failing: 1, ms: 20 });
    const shown = show();
    await Bun.sleep(5);
    onlineManager.setOnline(false);
    await Bun.sleep(100);
    const ended = await Promise.race([save().then(() => "saved"), Bun.sleep(300).then(() => "busy")]);
    const gone = shown();
    onlineManager.setOnline(true);
    await Bun.sleep(150);
    say({ ended, gone, back: shown(), saved: api.saved });`);
  expect(result).toStrictEqual({
    ended: "saved",
    gone: 2,
    back: 2,
    saved: 2,
  });
});

test("a change is never sent again when the API answers with another address", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${CLIENT}
    const { openDoor } = await import("#/lib/api-door.ts");
    const sent = [];
    const api = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => {
      const { pathname } = new URL(request.url);
      sent.push(request.method + " " + pathname);
      const status = Number(pathname.split("/").at(-1));
      return status > 0 ? new Response(null, { status, headers: { location: "/api/notes" } }) : Response.json({});
    } });
    const web = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: openDoor({ apiUrl: () => api.url.origin, allowed: ["/api/notes/*"], cookies: [] }) });
    const send = createApiFetch({ address: "" });
    const ways = async (server) => {
      const result = {};
      for (const method of ["POST", "PATCH", "DELETE", "GET"]) for (const status of [303, 307, 308]) {
        sent.length = 0;
        const end = await read(send(server.url.origin + "/api/notes/" + status, { method })).then(() => "answer", ({ code, mayRepeat }) => code + " " + mayRepeat);
        result[method + " " + status] = [end, sent.length];
      }
      return result;
    };
    const direct = await ways(api);
    const door = await ways(web);
    const form = await fetch(web.url.origin + "/api/notes/303", { method: "POST", redirect: "manual" });
    const again = await fetch(web.url.origin + "/api/notes/307", { method: "POST", redirect: "manual" });
    say({ direct, door, form: [form.status, form.headers.get("location")], again: [again.status, again.headers.get("location")] });`);
  const ends = Object.fromEntries(
    ["POST", "PATCH", "DELETE", "GET"].flatMap((method) =>
      [303, 307, 308].map((status) => [
        `${method} ${status}`,
        method === "GET" ? ["answer", 2] : ["upstream_error false", 1],
      ]),
    ),
  );
  expect(result).toStrictEqual({
    direct: ends,
    door: ends,
    form: [303, "/api/notes"],
    again: [502, null],
  });
  expect(log.split("the API did not answer").length - 1).toBe(7);
});

test("a slower address with a gap in it is refused at the start", async () => {
  expect.hasAssertions();
  const { result } = await run(`${CLIENT}
    const { openDoor } = await import("#/lib/api-door.ts");
    const tried = (make) => { try { make(); return "made"; } catch ({ name }) { return name; } };
    const keys = ["GET /api/a b", "GET  /api/a", "/api/a", "GET api/a", "GET /api/a%20b", "POST /api/reports/*"];
    say(keys.map((key) => { const slower = { [key]: 60_000 }; return [tried(() => createApiClient(hc, { address: "", slower })), tried(() => openDoor({ apiUrl: () => "", allowed: [], cookies: [], slower }))]; }));`);
  expect(result).toStrictEqual([
    ...Array.from({ length: 4 }, () => ["TypeError", "TypeError"]),
    ["made", "made"],
    ["made", "made"],
  ]);
});

const DOOR = `
  import { openDoor } from "#/lib/api-door.ts";
  const asked = [];
  const left = [];
  const answers = {
    "/api/notes/storable": () => new Response("{}", { headers: [["cache-control", "public, max-age=600"], ["cdn-cache-control", "max-age=600"], ["expires", "Fri, 01 Jan 2100 00:00:00 GMT"], ["etag", "a"], ["x-internal", "1"], ["x-ours", "2"], ["access-control-allow-origin", "*"], ["set-cookie", "session=new; HttpOnly"], ["set-cookie", "other=1"]] }),
    "/api/notes/moved": () => new Response(null, { status: 302, headers: { location: "/signin" } }),
    "/api/notes/empty": () => new Response(null, { status: 204 }),
    "/api/notes/silent": () => new Promise(() => {}),
    "/api/notes/stream": () => new Response(new ReadableStream({ start: async (c) => { c.enqueue("data: a\\n\\n"); await Bun.sleep(400); c.enqueue("data: b\\n\\n"); c.close(); } }), { headers: { "content-type": "text/event-stream", "cache-control": "public" } }),
    "/api/notes/zipped": () => new Response(Bun.gzipSync("zipped"), { headers: { "content-encoding": "gzip" } }),
  };
  const api = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async (request) => {
    const path = request.url.slice(api.url.origin.length);
    request.signal.addEventListener("abort", () => left.push(path));
    const body = path.endsWith("silent") ? "" : await request.text();
    asked.push({ method: request.method, path, headers: Object.fromEntries(request.headers), body });
    return (answers[path] ?? (() => new Response("ok")))();
  } });
  const settings = { apiUrl: () => api.url.origin + "/", allowed: ["/api/notes/*", "/api/me", "/api/teams/*/notes", "/mcp", "/api/tasks:batch", "/api/@me", "/api/a b", "/api/a;b"], cookies: ["session"] };
  const serve = (more = {}) => { const door = openDoor({ ...settings, ...more }); return Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: door }); };
  const web = serve({ headersToApi: ["x-ours", "Cookie", "cache-control"], headersToBrowser: ["x-ours", "Set-Cookie", "cache-control"], addHeaders: () => ({ "x-added": "1" }) });
  const small = serve({ maxBodyBytes: 10 });
  const dead = serve({ apiUrl: () => "http://127.0.0.1:1" });
  const ask = async (path, init = {}, from = web) => {
    const answer = await fetch(from.url.origin + path, { redirect: "manual", ...init });
    return { status: answer.status, headers: Object.fromEntries(answer.headers), cookies: answer.headers.getSetCookie(), body: await answer.text() };
  };
  const say = (result) => { console.log("RESULT " + JSON.stringify(result)); process.exit(0); };
`;

test("no answer of the shared door may be stored, and only named headers and cookies pass", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const result = { storable: await ask("/api/notes/storable?a=1&b=%2F".replace("?a=1&b=%2F", ""), { headers: { cookie: "session=s; tracking=t;  session=s2", authorization: "Bearer x", origin: "http://shop.test", "sec-fetch-site": "cross-site", "x-ours": "o", "x-forwarded-for": "1.2.3.4", "x-other": "x" } }) };
    result.sent = asked.at(-1).headers;
    result.all = [];
    for (const [path, init, from] of [["/api/notes/moved"], ["/api/notes/empty"], ["/api/notes/stream"], ["/api/notes/zipped"], ["/api/secret"], ["/api/notes", { method: "PUT" }], ["/api/notes", {}, dead], ["/api/notes", { method: "POST", body: "12345678901" }, small], ["/api/notes/silent"]]) {
      const answer = await ask(path, init, from);
      result.all.push([answer.status, answer.headers["cache-control"], answer.body.startsWith("{") ? JSON.parse(answer.body).error.code : answer.body, answer.headers.location]);
    }
    say(result);`);
  const { storable, sent, all } = result;
  expect(
    Object.keys(storable.headers)
      .filter(
        (name) =>
          !["date", "content-length", "transfer-encoding"].includes(name),
      )
      .toSorted(),
  ).toStrictEqual(["cache-control", "content-type", "set-cookie", "x-ours"]);
  expect(storable.headers["cache-control"]).toBe("private, no-store");
  expect(storable.cookies).toStrictEqual(["session=new; HttpOnly"]);
  expect(sent.cookie).toBe("session=s; session=s2");
  expect([
    sent.origin,
    sent["sec-fetch-site"],
    sent["x-ours"],
    sent["x-added"],
  ]).toStrictEqual(["http://shop.test", "cross-site", "o", "1"]);
  for (const name of ["authorization", "x-forwarded-for", "x-other"]) {
    expect(sent, name).not.toHaveProperty([name]);
  }
  const never = "private, no-store";
  expect(all).toStrictEqual([
    [302, never, "", "/signin"],
    [204, never, "", null],
    [200, `${never}, no-transform`, "data: a\n\ndata: b\n\n", null],
    [200, never, "zipped", null],
    [404, never, "not_found", null],
    [405, never, "invalid_request", null],
    [502, never, "upstream_error", null],
    [413, never, "too_large", null],
    [504, never, "upstream_timeout", null],
  ]);
  expect(log).toMatch(/the door dropped a cookie/u);
  expect(log).toMatch(/"route":"\/api\/notes\/\*"/u);
  expect(log).not.toMatch(/silent|127\.0\.0\.1/u);
});

test("the shared door tells a proxy not to hold back or change an answer that the API sends in parts", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const parts = (headers) => () => new Response(new ReadableStream({ start: async (c) => { c.enqueue("waiting\\n"); await Bun.sleep(400); c.enqueue("done\\n"); c.close(); } }), { headers: { "content-type": "application/octet-stream", ...headers } });
    Object.assign(answers, {
      "/api/notes/export": parts({ "cache-control": "no-store, No-Transform", "x-accel-buffering": "no" }),
      "/api/notes/public": parts({ "cache-control": "public, max-age=600, no-transform" }),
      "/api/notes/unbuffered": parts({ "x-accel-buffering": "NO, no" }),
      "/api/notes/buffered": parts({ "x-accel-buffering": "yes", "cache-control": "x-no-transform" }),
    });
    const patient = serve({ slower: { "GET /api/notes/*": 60_000 } });
    const result = {};
    for (const name of ["export", "public", "unbuffered", "buffered", "stream", "empty"]) { const { headers } = await ask("/api/notes/" + name, {}, patient); result[name] = [headers["cache-control"], headers["x-accel-buffering"] ?? null]; }
    const answer = await fetch(patient.url.origin + "/api/notes/export");
    const from = performance.now();
    const reader = answer.body.getReader();
    result.first = new TextDecoder().decode((await reader.read()).value);
    result.isEarly = performance.now() - from < 300;
    say(result);`);
  const never = "private, no-store";
  expect(result).toStrictEqual({
    export: [`${never}, no-transform`, "no"],
    public: [`${never}, no-transform`, null],
    unbuffered: [never, "no"],
    buffered: [never, null],
    stream: [`${never}, no-transform`, "no"],
    empty: [never, null],
    first: "waiting\n",
    isEarly: true,
  });
  expect(log).not.toMatch(/x-accel-buffering/u);
});

test("the shared door opens only the named addresses, however they are written", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    const door = openDoor({ ...settings, openToOtherSites: ["/api/sessions"] });
    const status = async (path) => { const before = asked.length; const answer = await door(new Request("http://web.test" + path)); return [answer.status, asked.length > before ? asked.at(-1).path : null]; };
    const result = {};
    for (const path of ["/mcp", "/api/tasks:batch", "/api/tasks%3Abatch", "/api/@me", "/api/a%20b", "/api/a;b", "/api/a%3Bb", "/api/notes", "/api/notes/1/parts?q=%2F..", "/api/%6eotes", "/api/me", "/api/teams/7/notes", "/api/notes/a%2Fb", "/api/notes/%252e%252e/x",
      "/", "/mcp/a", "/api", "/api/", "/api/sessions", "/api/notes-secret", "/api/me/more", "/api/teams/7", "/api/teams/7/notes/1", "/api//notes", "/api/notes/", "/api/notes/../sessions", "/api/notes/%2e%2e/sessions", "/api/notes%2F..%2Fsessions", "/api/notes%2f1", "/api/notes/a%0Ab", "/api/notes/a%E2%80%A8b", "/API/notes", "/x/api/notes", "/api/%", "//api/notes", "/api/notes\\\\..\\\\sessions", "/health"]) result[path] = await status(path);
    say(result);`);
  expect(result).toStrictEqual({
    "/mcp": [200, "/mcp"],
    "/api/tasks:batch": [200, "/api/tasks:batch"],
    "/api/tasks%3Abatch": [200, "/api/tasks:batch"],
    "/api/@me": [200, "/api/@me"],
    "/api/a%20b": [200, "/api/a%20b"],
    "/api/a;b": [200, "/api/a;b"],
    "/api/a%3Bb": [200, "/api/a;b"],
    "/api/notes": [200, "/api/notes"],
    "/api/notes/1/parts?q=%2F..": [200, "/api/notes/1/parts?q=%2F.."],
    "/api/%6eotes": [200, "/api/notes"],
    "/api/me": [200, "/api/me"],
    "/api/teams/7/notes": [200, "/api/teams/7/notes"],
    "/api/notes/a%2Fb": [200, "/api/notes/a%2Fb"],
    "/api/notes/%252e%252e/x": [200, "/api/notes/%252e%252e/x"],
    ...Object.fromEntries(
      [
        "/",
        "/mcp/a",
        "/api",
        "/api/",
        "/api/sessions",
        "/api/notes-secret",
        "/api/me/more",
        "/api/teams/7",
        "/api/teams/7/notes/1",
        "/api//notes",
        "/api/notes/",
        "/api/notes/../sessions",
        "/api/notes/%2e%2e/sessions",
        "/api/notes%2F..%2Fsessions",
        "/api/notes%2f1",
        "/api/notes/a%0Ab",
        "/api/notes/a%E2%80%A8b",
        "/API/notes",
        "/x/api/notes",
        "/api/%",
        "//api/notes",
        String.raw`/api/notes\..\sessions`,
        "/health",
      ].map((address) => [address, [404, null]]),
    ),
  });
});

test("the shared door sends a change once and whole, also when the API or the visitor leaves", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    const got = [];
    const net = await import("node:net");
    const drops = net.createServer((socket) => { let text = ""; let count = 0; socket.on("error", () => {}); socket.on("data", (data) => {
      text += data;
      if (!/\\r\\n0\\r\\n\\r\\n$|\\r\\n\\r\\n\\w$/u.test(text)) return;
      text = "";
      count += 1;
      got.push(count);
      if (count === 1) socket.write("HTTP/1.1 200 OK\\r\\ncontent-length: 2\\r\\n\\r\\nok"); else socket.destroy();
    }); });
    await new Promise((resolve) => drops.listen(0, "127.0.0.1", resolve));
    const flaky = serve({ apiUrl: () => "http://127.0.0.1:" + drops.address().port });
    const text = "x".repeat(300_000);
    const large = await ask("/api/notes", { method: "POST", body: text, headers: { "content-type": "application/octet-stream" } });
    const result = { large: [large.status, asked.at(-1).body === text] };
    result.small = (await ask("/api/notes", { method: "POST", body: "1234567890" }, small)).status;
    result.wholeSmall = asked.at(-1).body;
    result.chunked = (await ask("/api/notes", { method: "POST", duplex: "half", body: new ReadableStream({ start: (c) => { c.enqueue("123456"); c.enqueue("7890123"); c.close(); } }) }, small)).status;
    result.askedAfterChunked = asked.length;
    answers["/api/notes/slow"] = async () => { await Bun.sleep(400); return new Response("slow"); };
    result.slow = [(await ask("/api/notes/slow")).status, (await ask("/api/notes/slow", {}, serve({ slower: { "GET /api/notes/slow": 600_000 } }))).status];
    result.late = (await ask("/api/notes/silent", { method: "POST", body: "a" })).status;
    result.silent = asked.filter(({ path }) => path === "/api/notes/silent").length;
    result.first = (await ask("/api/notes", { method: "POST", body: "a" }, flaky)).status;
    await Bun.sleep(50);
    result.second = (await ask("/api/notes", { method: "POST", body: "b" }, flaky)).status;
    result.got = got;
    const patient = serve({ slower: { "GET /api/notes/silent": 3_000_000 } });
    const visitor = new AbortController();
    const visit = ask("/api/notes/silent", { signal: visitor.signal }, patient).catch(({ name }) => name);
    while (asked.at(-1).method !== "GET") await Bun.sleep(5);
    left.length = 0;
    visitor.abort();
    result.visit = await visit;
    for (let tries = 0; tries < 200 && left.length === 0; tries += 1) await Bun.sleep(10);
    result.left = left;
    const pieces = new ReadableStream({ start: (c) => { for (let at = 0; at < 60_000; at += 1) c.enqueue(new Uint8Array(1)); c.close(); } });
    const start = performance.now();
    result.pieces = (await openDoor({ ...settings, maxBodyBytes: 100_000, slower: { "POST /api/notes": 600_000 } })(new Request("http://web.test/api/notes", { method: "POST", body: pieces, duplex: "half" }))).status;
    result.quick = performance.now() - start < 1500;
    say(result);`);
  expect(result).toStrictEqual({
    large: [200, true],
    small: 200,
    wholeSmall: "1234567890",
    chunked: 413,
    askedAfterChunked: 2,
    slow: [504, 200],
    late: 504,
    silent: 1,
    first: 200,
    second: 502,
    got: [1, 2],
    visit: "AbortError",
    left: ["/api/notes/silent"],
    pieces: 200,
    quick: true,
  });
});

test("the shared door ends an answer that goes silent, but not one that is slow, an event stream, or read slowly", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const { createApiFetch, read } = await import("#/lib/api-client.ts");
    const pieces = (type, count, gap, isOpen) => () => new Response(new ReadableStream({ start: async (c) => { try { for (let at = 0; at < count; at += 1) { c.enqueue(new TextEncoder().encode("ab")); await Bun.sleep(gap); } if (!isOpen) c.close(); } catch {} } }), { headers: { "content-type": type } });
    answers["/api/notes/half"] = pieces("application/json", 1, 0, true);
    answers["/api/me"] = answers["/api/notes/half"];
    answers["/api/notes/long"] = pieces("application/json", 8, 60);
    answers["/api/notes/later"] = pieces("application/json", 2, 400);
    answers["/api/notes/events"] = pieces("text/event-stream", 2, 400);
    answers["/api/notes/big"] = () => new Response("x".repeat(4_000_000));
    const patient = serve({ slower: { "GET /api/notes/later": 60_000, "GET /api/notes/half": 6_000_000 } });
    const forever = serve({ slower: { "GET /api/notes/later": Infinity } });
    const text = async (path, from = web, signal) => {
      const start = performance.now();
      const body = await fetch(from.url.origin + "/api/notes/" + path, { signal }).then((answer) => answer.text()).catch(() => "cut off");
      return [body.length > 20 ? body.length : body, performance.now() - start > 140];
    };
    const result = {};
    [result.half, result.later, result.long, result.patient, result.forever, result.events] = await Promise.all([text("half"), text("later"), text("long"), text("later", patient), text("later", forever), text("events")]);
    result.left = left.filter((path) => path === "/api/notes/half").length;
    const reader = (await fetch(web.url.origin + "/api/notes/big")).body.getReader();
    let size = (await reader.read()).value.length;
    await Bun.sleep(400);
    for (let part = await reader.read(); !part.done; part = await reader.read()) size += part.value.length;
    result.readSlowly = size;
    result.ours = await read(createApiFetch({ address: "" })(web.url.origin + "/api/me")).catch(({ code, mayRepeat }) => [code, mayRepeat]);
    left.length = 0;
    const visitor = new AbortController();
    const visit = text("half", patient, visitor.signal);
    await Bun.sleep(50);
    visitor.abort();
    result.visit = await visit;
    for (let tries = 0; tries < 200 && !left.includes("/api/notes/half"); tries += 1) await Bun.sleep(10);
    result.leftAfterVisit = left.filter((path) => path !== "/api/me");
    say(result);`);
  const cut = ["cut off", true];
  expect(result).toStrictEqual({
    half: cut,
    later: cut,
    long: ["ab".repeat(8), true],
    patient: ["abab", true],
    forever: ["abab", true],
    events: ["abab", true],
    left: 1,
    readSlowly: 4_000_000,
    ours: ["upstream_timeout", false],
    visit: ["cut off", false],
    leftAfterVisit: ["/api/notes/half"],
  });
  const ended = log
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter(
      ({ message, route }) =>
        message === "the API stopped in the middle of an answer" &&
        route !== "/api/me",
    );
  expect(
    ended.map(({ level, method, route }) => [level, method, route]),
  ).toStrictEqual([
    ["error", "GET", "/api/notes/*"],
    ["error", "GET", "/api/notes/*"],
  ]);
  expect(
    log.split("\n").filter((line) => line !== "" && !line.startsWith("{")),
  ).toStrictEqual([]);
});

test("a slow or broken upload to the shared door ends with an answer", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    globalThis.Buffer = undefined;
    const whole = openDoor({ ...settings, maxBodyBytes: 100 });
    const patient = openDoor({ ...settings, maxBodyBytes: 100, slower: { "POST /api/notes": 600_000 } });
    const upload = async (start, signal, door = whole) => {
      const body = new ReadableStream({ start });
      const from = performance.now();
      const answer = await Promise.race([door(new Request("http://web.test/api/notes", { method: "POST", duplex: "half", body, signal })).catch(({ message }) => ({ status: message })), Bun.sleep(3000)]);
      if (answer === undefined) return "no answer";
      return [answer.status, answer.headers?.get("cache-control"), performance.now() - from < 1000];
    };
    const result = { whole: await upload((c) => { c.enqueue(new TextEncoder().encode("whole")); c.close(); }), body: asked.at(-1)?.body, stuck: await upload((c) => { c.enqueue(new Uint8Array(1)); }) };
    const leaving = new AbortController();
    const visitor = upload((c) => { c.enqueue(new Uint8Array(1)); }, leaving.signal, patient);
    await Bun.sleep(20);
    leaving.abort();
    result.left = await visitor;
    result.broken = await upload((c) => { c.enqueue(new Uint8Array(1)); c.error(new Error("the visitor left")); });
    result.asked = asked.length;
    say(result);`);
  const never = "private, no-store";
  expect(result).toStrictEqual({
    whole: [200, never, true],
    body: "whole",
    stuck: [504, never, true],
    left: [502, never, true],
    broken: [400, never, true],
    asked: 1,
  });
});

test("the shared door refuses a change from another website, and nothing else", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    const door = openDoor({ ...settings, allowed: ["/api/notes/*", "/mcp"], openToOtherSites: ["/mcp"], addHeaders: () => ({ authorization: "Bearer internal" }) });
    const own = { origin: "https://web.test", host: "web.test" };
    const other = { origin: "https://evil.test", host: "web.test" };
    const json = { "content-type": "application/json" };
    const form = { "content-type": "application/x-www-form-urlencoded" };
    const cases = {
      own: [own], ownWithoutOrigin: [{ "sec-fetch-site": "same-origin", ...form }], behindProxy: [{ origin: "https://web.test", host: "10.0.0.1:3000", "x-forwarded-host": "web.test" }], ownBehindTls: [{ ...own, "x-forwarded-proto": "https" }], ownBehindTwoProxies: [{ ...own, "x-forwarded-proto": "https, http" }], ownHttp: [{ origin: "http://web.test", host: "web.test" }], ownHttpOddPort: [{ origin: "http://web.test:443", host: "web.test:443" }], ownBrowserSaysSo: [{ origin: "https://web.test", host: "10.0.0.1:3000", "sec-fetch-site": "same-origin" }],
      ownUpload: [{ ...own, "content-type": "multipart/form-data; boundary=a" }],
      program: [{ host: "web.test" }], programJson: [json], programBearer: [{ authorization: "Bearer a", ...form }],
      read: [{ ...other, "sec-fetch-site": "cross-site" }, "GET"], head: [other, "HEAD"], named: [{ ...other, "sec-fetch-site": "cross-site", ...form }, "POST", "/mcp"], asksFirst: [other, "OPTIONS", "/mcp"], firstInList: [{ origin: "https://web.test", host: "10.0.0.1", "x-forwarded-host": "web.test, node.test:30080" }], middleInList: [{ origin: "https://web.test", host: "10.0.0.1", "x-forwarded-host": "cdn.test,web.test , node.test" }], lastInList: [{ origin: "https://web.test", host: "10.0.0.1", "x-forwarded-host": "node.test, web.test" }], emptyList: [{ ...own, "x-forwarded-host": " , " }], sixInList: [{ origin: "https://[::1]:3000", host: "10.0.0.1", "x-forwarded-host": "node.test, [::1]:3000" }], ownPort: [{ origin: "https://web.test", host: "web.test:443" }], ownProxyPort: [{ origin: "https://web.test", host: "10.0.0.1", "x-forwarded-host": "web.test:443" }],
      weaker: [{ origin: "http://web.test", host: "web.test", "sec-fetch-site": "cross-site" }], weakerOld: [{ origin: "http://web.test", host: "web.test", "x-forwarded-proto": "https" }], weakerDirect: [{ origin: "http://web.test", host: "web.test" }, "POST", "/api/notes", "https://web.test"], strange: [{ origin: "ftp://web.test", host: "web.test" }], notInList: [{ ...other, "x-forwarded-host": "outer.test, web.test, inner.test:3000" }], notByHost: [{ origin: "https://10.0.0.1", host: "10.0.0.1", "x-forwarded-host": "web.test, inner.test" }], weakerInList: [{ origin: "http://web.test", host: "10.0.0.1", "x-forwarded-host": "web.test, inner.test", "x-forwarded-proto": "https, http" }], ...Object.fromEntries(["web.test@evil.test", "evil.test/x", "evil.test?a", "evil.test#a", "evil.test\\\\a"].map((name, at) => ["malformed" + at, [{ ...other, "x-forwarded-host": name + ", web.test" }]])), partOfName: [{ origin: "https://web.test", host: "10.0.0.1", "x-forwarded-host": "a.web.test, web.test.evil.test" }], sameSiteInList: [{ origin: "https://a.test", host: "10.0.0.1", "x-forwarded-host": "a.test, web.test", "sec-fetch-site": "same-site" }],
      other: [{ ...other, "sec-fetch-site": "cross-site", ...json }], otherOld: [other], otherPatch: [other, "PATCH"], otherDelete: [other, "DELETE"], sibling: [{ origin: "https://a.web.test", host: "web.test", "sec-fetch-site": "same-site" }], siblingWithoutOrigin: [{ host: "web.test", "sec-fetch-site": "same-site", ...json }],
      hidden: [{ origin: "null", host: "web.test" }], withoutOrigin: [{ "sec-fetch-site": "cross-site", ...json }], formOfNobody: [form], notNamedAsksFirst: [other, "OPTIONS"], bearerWithCookie: [{ ...other, authorization: "Bearer a", cookie: "session=s" }],
    };
    const result = {};
    for (const [name, [headers, method = "POST", path = "/api/notes", site = "http://web.test"]] of Object.entries(cases)) {
      const before = asked.length;
      const answer = await door(new Request(site + path, { method, headers }));
      result[name] = [answer.status, asked.length - before];
    }
    say(result);`);
  const passes = [
    "own",
    "ownWithoutOrigin",
    "behindProxy",
    "ownUpload",
    "program",
    "programJson",
    "programBearer",
    "read",
    "head",
    "named",
    "asksFirst",
    "firstInList",
    "middleInList",
    "lastInList",
    "emptyList",
    "sixInList",
    "ownPort",
    "ownProxyPort",
    "ownBehindTls",
    "ownBehindTwoProxies",
    "ownHttp",
    "ownHttpOddPort",
    "ownBrowserSaysSo",
  ];
  const refused = [
    "weaker",
    "weakerOld",
    "weakerDirect",
    "strange",
    "notInList",
    "notByHost",
    "weakerInList",
    "malformed0",
    "malformed1",
    "malformed2",
    "malformed3",
    "malformed4",
    "partOfName",
    "sameSiteInList",
    "other",
    "otherOld",
    "otherPatch",
    "otherDelete",
    "sibling",
    "siblingWithoutOrigin",
    "hidden",
    "withoutOrigin",
    "formOfNobody",
    "bearerWithCookie",
  ];
  expect(result).toStrictEqual({
    ...Object.fromEntries(passes.map((name) => [name, [200, 1]])),
    ...Object.fromEntries(refused.map((name) => [name, [403, 0]])),
    notNamedAsksFirst: [405, 0],
  });
});

test("another website gets the API's permission only for an address that the door names for it", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    answers["/mcp"] = answers["/api/notes"] = () => new Response("ok", { headers: { "access-control-allow-origin": "*" } });
    const door = openDoor({ ...settings, openToOtherSites: ["/mcp"] });
    const look = async (path, method) => {
      const answer = await door(new Request("http://web.test" + path, { method, headers: { origin: "https://evil.test", "access-control-request-method": "POST", "access-control-request-headers": "authorization" } }));
      const { headers } = asked.at(-1);
      return [answer.headers.get("access-control-allow-origin"), headers["access-control-request-method"] ?? null, headers["access-control-request-headers"] ?? null];
    };
    say({ named: await look("/mcp", "OPTIONS"), other: await look("/api/notes", "GET") });`);
  expect(result).toStrictEqual({
    named: ["*", "POST", "authorization"],
    other: [null, null, null],
  });
});

test("a header passes the shared door only in the direction that names it, and may never make an answer storable", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    answers["/api/notes/named"] = () => new Response("ok", { headers: { "x-up": "api", "x-down": "api", "cdn-cache-control": "max-age=60", "surrogate-control": "max-age=60", expires: "Fri, 01 Jan 2100 00:00:00 GMT" } });
    const named = serve({ headersToApi: ["x-up"], headersToBrowser: ["x-down", "cdn-cache-control", "surrogate-control", "expires"] });
    const { headers } = await ask("/api/notes/named", { headers: { "x-up": "browser", "x-down": "browser" } }, named);
    const got = asked.at(-1).headers;
    const names = ["x-up", "x-down", "cdn-cache-control", "surrogate-control", "expires"];
    say({ api: names.map((name) => got[name] ?? null), browser: names.map((name) => headers[name] ?? null) });`);
  expect(result).toStrictEqual({
    api: ["browser", null, null, null, null],
    browser: [null, "api", null, null, null],
  });
});

test("a header that every browser or Cloudflare sends passes the shared door only if the door names it", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const seen = async (door) => {
      await ask("/api/notes/browser", { headers: { "user-agent": "Firefox", referer: "http://web.test/", "accept-language": "th", "cf-connecting-ip": "192.0.2.1" } }, door);
      const { headers } = asked.at(-1);
      return [headers["user-agent"] === "Firefox", "referer" in headers, headers["accept-language"] === "th", "cf-connecting-ip" in headers];
    };
    say({ unnamed: await seen(serve()), named: await seen(serve({ headersToApi: ["user-agent", "referer", "accept-language", "cf-connecting-ip"] })) });`);
  expect(result).toStrictEqual({
    unnamed: [false, false, false, false],
    named: [true, true, true, true],
  });
  expect(log).not.toMatch(/dropped a header/u);
});

test("a cookie whose name ends differently each time passes the shared door by its fixed start", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const state = "Ab3-x_9ZkQ";
    const names = ["verifier_" + state, "verifier_two", "verifier_", "verifier", "verifie", "Verifier_a", "xverifier_a", "session", "session2", "return_" + state, "other_word_" + state, "a_b_c_" + state, state, "sessionId", "__Host-session", "__Secure-return_" + state, "sign_oDib6_ksBbYbuwxi", "sign_KJHGFDSAQWERTYUI", "back_daabbfcd-7f06-4182", "back_y_9ZkQ", "XSRF-TOKEN", "verifier_ a", "verifier_\\"a", "verifier_, evil"];
    answers["/api/notes/cookies"] = () => new Response("ok", { headers: names.map((name) => ["set-cookie", name + "=secret; Path=/; HttpOnly"]) });
    const door = serve({ cookies: ["session", "verifier_*"] });
    const answer = await ask("/api/notes/cookies", { headers: { cookie: names.map((name) => name + "=secret").join("; ") } }, door);
    const refused = ["*", "ver*fier", "*verifier", "verifier_**", "verifier_*; x", "__Host-*", "__Secure-*", "__host-*", "__Http-*", "__HOST-HTTP-*", "a\\"b", "a/b", "si_*\\n"].map((name) => { try { openDoor({ ...settings, cookies: ["session", name] }); return "opened"; } catch ({ message }) { return message; } });
    say({ sent: asked.at(-1).headers.cookie, got: answer.cookies, refused });`);
  const passed = ["verifier_Ab3-x_9ZkQ", "verifier_two", "session"];
  expect(result.sent).toStrictEqual(
    passed.map((name) => `${name}=secret`).join("; "),
  );
  expect(result.got).toStrictEqual(
    passed.map((name) => `${name}=secret; Path=/; HttpOnly`),
  );
  for (const message of result.refused) {
    expect(message).toMatch(/only at the end/u);
  }
  const named = log
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line).name);
  expect(named).toStrictEqual([
    "verifier_",
    "verifier",
    "verifie",
    "*",
    "xverifier_a",
    "session2",
    "return_*",
    "other_*",
    "a_*",
    "sessionId",
    "__Host-session",
    "__Secure-return_*",
    "sign_*",
    "back_*",
    "XSRF-TOKEN",
  ]);
  expect(log).not.toMatch(/secret|Ab3|9ZkQ|oDib|KJHG|daab|evil/u);
});

test("a cookie with an odd space before its name is not the cookie that the shared door names", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const odd = ["\\u00a0__Host-sid=evil", "\\u00a0verifier_a=evil", "__Host-sid\\u00a0=evil"];
    answers["/api/notes/cookies"] = () => new Response("ok", { headers: [...odd, " \\t__Host-sid=b"].map((each) => ["set-cookie", each]) });
    const door = openDoor({ ...settings, cookies: ["__Host-sid", "verifier_*"] });
    const answer = await door(new Request("http://web.test/api/notes/cookies", { headers: { cookie: ["first=1", ...odd, " \\t__Host-sid=a"].join(";") } }));
    say({ sent: asked.at(-1).headers.cookie, got: answer.headers.getSetCookie() });`);
  expect(result).toStrictEqual({ sent: "__Host-sid=a", got: ["__Host-sid=b"] });
  expect(log).not.toMatch(/evil/u);
});

test("a picture keeps the time that the API gives it, for this person only, and nothing else does", async () => {
  expect.hasAssertions();
  const { result } = await run(`${DOOR}
    const send = (type, cache, more = {}, status = 200) => () => new Response("x", { status, headers: { "content-type": type, "cache-control": cache, ...more } });
    const cases = {
      map: send("image/png", "private, max-age=86400"), open: send("IMAGE/webp", "public, s-maxage=9, Max-Age=60, immutable"), whole: send("image/png", "max-age=60, no-transform"),
      silent: send("image/png", "private"), never: send("image/png", "no-store, max-age=60"), checked: send("image/png", "no-cache, max-age=60"), shared: send("image/png", "s-maxage=60"), odd: send("image/png", "max-age=1x"),
      data: send("application/json", "private, max-age=60"), like: send("text/html; image/png", "max-age=60"), failed: send("image/png", "max-age=60", {}, 404), signedIn: send("image/png", "max-age=60", { "set-cookie": "session=a" }), saved: send("image/png", "max-age=60"), looked: send("image/png", "max-age=60"), moved: send("image/png", "max-age=60", { location: "/" }, 302),
      quoted: send("image/png", 'ext="foo, max-age=86400, bar"'), quotedData: send("application/json", 'ext="foo, no-transform, bar"'), named: send("image/png", 'no-cache="x-secret", max-age=60'), valued: send("image/png", "no-store=1, max-age=60"),
      kept: send("application/json", 'no-transform, private="x"'), hex: send("image/png", "max-age=0x10"), half: send("image/png", "max-age=1.5"), twice: send("image/png", "max-age=3600, max-age=0"), zero: send("image/png", "max-age=0"), twoTypes: send("image/png, text/html", "max-age=60"), noType: send("image/", "max-age=60"), withCharset: send("image/svg+xml; charset=utf-8", "max-age=60"),
    };
    const result = {};
    for (const [name, answer] of Object.entries(cases)) { answers["/api/notes/" + name] = answer; result[name] = (await ask("/api/notes/" + name, { method: { saved: "POST", looked: "HEAD" }[name] ?? "GET" })).headers["cache-control"]; }
    say(result);`);
  const never = "private, no-store";
  expect(result).toStrictEqual({
    map: "private, max-age=86400",
    open: "private, max-age=60",
    whole: "private, max-age=60, no-transform",
    silent: never,
    never,
    checked: never,
    shared: never,
    odd: never,
    data: never,
    like: never,
    failed: never,
    signedIn: never,
    saved: never,
    looked: "private, max-age=60",
    moved: never,
    quoted: never,
    quotedData: never,
    kept: "private, no-store, no-transform",
    named: never,
    valued: never,
    hex: never,
    half: never,
    twice: never,
    zero: never,
    twoTypes: never,
    noType: never,
    withCharset: "private, max-age=60",
  });
});

test("an answer that breaks off is told once, without its address, and the browser sees that it is not whole", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const net = await import("node:net");
    const broken = net.createServer((socket) => {
      socket.on("error", () => {});
      socket.once("data", (asked) => {
        const type = String(asked).includes("stream") ? "text/event-stream" : "application/json";
        socket.write("HTTP/1.1 200 OK\\r\\ncontent-type: " + type + "\\r\\ntransfer-encoding: chunked\\r\\n\\r\\n3\\r\\nabc\\r\\n");
        setTimeout(() => socket.destroy(), 3000);
      });
    });
    await new Promise((resolve) => broken.listen(0, "127.0.0.1", resolve));
    const from = serve({ apiUrl: () => "http://127.0.0.1:" + broken.address().port });
    const ends = [];
    for (const name of ["data", "stream"]) ends.push(await ask("/api/notes/" + name + "?search=jane", {}, from).then(() => "whole", () => "broken"));
    const leaving = new AbortController();
    const answer = await fetch(from.url.origin + "/api/notes/data?search=jane", { signal: leaving.signal });
    leaving.abort();
    await answer.text().catch(() => {});
    await Bun.sleep(100);
    say(ends);`);
  expect(result).toStrictEqual(["broken", "broken"]);
  expect(log.match(/stopped in the middle of an answer/gu)).toHaveLength(2);
  expect(log).toContain('"route":"/api/notes/*"');
  expect(log).not.toMatch(/search|jane|127\.0\.0\.1|notes\/(?:data|stream)/u);
});

test("the shared door drops the cookies of a page that is left without a word, whatever cookies it names", async () => {
  expect.hasAssertions();
  const { result, log } = await run(`${DOOR}
    const { LEAVES_COOKIE } = await import("#/lib/api-limits.ts");
    const { LEFT_COOKIE, LOGGED_OUT_COOKIE } = await import("#/lib/never-kept.ts");
    const headers = { cookie: "session=s; " + LEAVES_COOKIE + "=1.2; " + LEFT_COOKIE + "=yes; " + LOGGED_OUT_COOKIE + "=3.4; other=o" };
    await ask("/api/notes/1", { headers });
    await ask("/api/notes/1", { headers }, serve({ cookies: ["session", "left*", "logged*", LEAVES_COOKIE] }));
    say(asked.map(({ headers: { cookie } }) => cookie));`);
  expect(result).toStrictEqual(["session=s", "session=s"]);
  expect(log.match(/dropped a cookie/gu)).toHaveLength(2);
  expect(log).not.toMatch(/left-(?:signed-out-at|this-page)|logged-out-at/u);
});

test("the shared door warns once about each name that it refuses, and never writes a value", async () => {
  expect.hasAssertions();
  const { log } = await run(`${DOOR}
    answers["/api/notes/more"] = () => new Response("ok", { headers: [["x-answer", "value-a"], ["set-cookie", "extra=value-b"]] });
    const door = openDoor(settings);
    const get = (path, headers = {}) => door(new Request("http://web.test" + path, { headers }));
    for (let time = 0; time < 3; time += 1) {
      await get("/api/notes/more", { "x-forgotten": "value-c", "sec-ch-ua": "value-d", "user-agent": "value-n", "cf-connecting-ip": "value-p", "cdn-loop": "value-q", referer: "http://web.test/value-o", "accept-language": "th", cookie: "session=value-e; forgotten=value-f; value-g; value.m@example.com=1; " + "value".repeat(20) + "=1" });
      await get("/api/teams/value-h/x?value-i=1");
      await get("/api/forgotten/value-j");
      await get("/api/9value-k/x");
      await get("/people/value-m");
      await get("/api/jane-smith/profile");
      await door(new Request("http://web.test/api/notes", { method: "POST", headers: { origin: "https://value-l.test" } }));
    }
    await get("/api/notes/more", { cookie: Array.from({ length: 1000 }, (_, at) => "scan-" + String.fromCharCode(97 + (at % 26), 97 + Math.floor(at / 26) % 26, 97 + Math.floor(at / 676)) + "=1").join("; ") });
    say({});`);
  const lines = log
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line))
    .filter(({ name = "" }: { name?: string }) => !name.startsWith("scan-"));
  expect(
    lines.map(({ level, message, name }) => [level, message, name]),
  ).toStrictEqual([
    [
      "warn",
      "the door dropped a header to the API that it does not name",
      "x-forgotten",
    ],
    ["warn", "the door dropped a cookie that it does not name", "forgotten"],
    ["warn", "the door dropped a cookie that it does not name", "*"],
    [
      "warn",
      "the door dropped a header to the browser that it does not name",
      "x-answer",
    ],
    ["warn", "the door dropped a cookie that it does not name", "extra"],
    [
      "warn",
      "the door refused an address that it does not name",
      "/api/teams/*",
    ],
    ["warn", "the door refused an address that it does not name", "/api/*/*"],
    ["warn", "the door refused an address that it does not name", "/*/*"],
    ["warn", "the door refused a change from another website", "/api/notes/*"],
  ]);
  expect(log).not.toMatch(/value|jane|people|forgotten\//u);
  expect(log.match(/\n/gu)?.length).toBeLessThan(119);
});
