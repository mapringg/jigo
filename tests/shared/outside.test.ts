import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { reservePorts } from "../../tools/launcher/ports.ts";
import { tree } from "../tree.ts";

const SHARED = path.join(import.meta.dirname, "../../src/shared");

function project(names: readonly string[], code: string) {
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(
      path.join(
        import.meta.dirname,
        "../../tests/shared/example-lib/error-codes.ts",
      ),
      "utf8",
    ),
    ...Object.fromEntries(
      names.map((name) => [
        `lib/${name}.ts`,
        readFileSync(path.join(SHARED, `${name}.ts`), "utf8"),
      ]),
    ),
    "run.ts": code,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../../node_modules"),
    path.join(cwd, "node_modules"),
  );
  return cwd;
}

function answerIn(stdout: string, stderr: string) {
  const line = stdout.split("\n").find((each) => each.startsWith("answer "));
  expect(line, `${stdout}\n${stderr}`).toBeDefined();
  return JSON.parse((line ?? "").slice("answer ".length));
}

function answers(names: readonly string[], code: string, env = {}) {
  const cwd = project(names, `${code}\nprocess.exit(0);`);
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env },
  });
  return answerIn(stdout, stderr);
}

const OUTSIDE = ["errors", "json", "log", "outside", "time-limit"];

test("an outside call always has a time limit, also while the answer is read, and refuses a redirect unless it is asked to follow", () => {
  expect.hasAssertions();
  const found = answers(
    OUTSIDE,
    `
    import { askOutside, outsideError, readOutside } from "#/lib/outside.ts";
    const sent: unknown[] = [];
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/moved") return new Response(null, { status: 302, headers: { location: "/end" } });
      if (pathname === "/silent") return new Promise(() => {});
      if (pathname === "/endless") return new Response(new ReadableStream({ start: (it) => it.enqueue(new Uint8Array([49])) }));
      sent.push([request.method, request.headers.get("content-type"), await request.text()]);
      return new Response("ok");
    } });
    const at = (path: string) => server.url.origin + path;
    const failure = async (work: Promise<unknown>) => work.then(() => "none", (error) => [error.name, error.code, outsideError(error).code]);
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 50);
    console.log("answer " + JSON.stringify({
      moved: await failure(askOutside(at("/moved"), { timeoutMs: 1000 })),
      missing: await failure(askOutside(at("/moved"), { timeoutMs: 1000, redirect: undefined })),
      followed: (await askOutside(at("/moved"), { timeoutMs: 1000, redirect: "follow" })).status,
      silent: await failure(askOutside(at("/silent"), { timeoutMs: 50 })),
      both: await failure(askOutside(at("/silent"), { timeoutMs: 50, signal: new AbortController().signal })),
      stopped: await failure(askOutside(at("/silent"), { timeoutMs: 5000, signal: stop.signal })),
      endless: await failure(askOutside(at("/endless"), { timeoutMs: 50 }).then((response) => response.text())),
      json: (await askOutside(at("/a"), { timeoutMs: 1000, method: "POST", json: { a: 1 }, headers: { "x-key": "k" } })).status,
      own: (await askOutside(at("/a"), { timeoutMs: 1000, method: "POST", json: 1, headers: { "content-type": "application/own+json" } })).status,
      form: (await askOutside(at("/a"), { timeoutMs: 1000, method: "POST", body: new URLSearchParams({ a: "1" }) })).status,
      sent,
    }));`,
  );
  expect(found).toStrictEqual({
    moved: ["TypeError", "UnexpectedRedirect", "upstream_error"],
    missing: ["TypeError", "UnexpectedRedirect", "upstream_error"],
    followed: 200,
    silent: ["TimeoutError", 23, "upstream_timeout"],
    both: ["TimeoutError", 23, "upstream_timeout"],
    stopped: ["AbortError", 20, "upstream_error"],
    endless: ["TimeoutError", 23, "upstream_timeout"],
    json: 200,
    own: 200,
    form: 200,
    sent: [
      ["GET", null, ""],
      ["POST", "application/json", '{"a":1}'],
      ["POST", "application/own+json", "1"],
      ["POST", "application/x-www-form-urlencoded;charset=UTF-8", "a=1"],
    ],
  });
});

test("a time limit follows the fake timers of a test, which the built-in one does not", () => {
  expect.hasAssertions();
  const cwd = project(OUTSIDE, "");
  writeFileSync(
    path.join(cwd, "limit.test.ts"),
    `
    import { expect, test, vi } from "vitest";
    import { askOutside } from "#/lib/outside.ts";
    test("jumps ahead", async () => {
      const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: async () => new Promise(() => {}) });
      vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
      const builtIn = AbortSignal.timeout(45_000);
      const asking = askOutside(server.url.href, { timeoutMs: 45_000 }).catch((error) => error.name);
      await vi.advanceTimersByTimeAsync(45_000);
      expect(await asking).toBe("TimeoutError");
      expect(builtIn.aborted).toBe(false);
      vi.useRealTimers();
      await server.stop(true);
    }, 3000);`,
  );
  const { status, stderr } = spawnSync("bun", ["test", "limit.test.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 15_000,
  });
  expect(status, stderr).toBe(0);
});

test("a time limit fails as the built-in one does, and never keeps the process alive", () => {
  expect.hasAssertions();
  const cwd = project(
    OUTSIDE,
    `
    import { askOutside } from "#/lib/outside.ts";
    import { timeLimit } from "#/lib/time-limit.ts";
    const facts = ({ constructor, name, code, message }: any) => [constructor.name, name, code, message];
    const [own, builtIn] = [timeLimit(5), AbortSignal.timeout(5)];
    await Bun.sleep(30);
    const wrong = [NaN, -1, Infinity, 2 ** 31].map((ms) => { try { timeLimit(ms); return "none"; } catch (error) { return (error as Error).name; } });
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("ok") });
    await askOutside(server.url.href, { timeoutMs: 5000 }).then((response) => response.text());
    server.stop(true);
    console.log("answer " + JSON.stringify({ own: facts(own.reason), builtIn: facts(builtIn.reason), wrong, at: Date.now() }));`,
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 15_000,
  });
  const ended = Date.now();
  const { at, own, builtIn, wrong } = answerIn(stdout, stderr);
  expect(own).toStrictEqual(builtIn);
  expect(wrong).toStrictEqual(Array.from({ length: 4 }, () => "RangeError"));
  expect(ended - at, `It went on for ${ended - at} ms`).toBeLessThan(1e3);
});

test("an answer of an outside service is checked, and any failure names the service's fault and keeps the reason", () => {
  expect.hasAssertions();
  const found = answers(
    OUTSIDE,
    `
    import { z } from "zod";
    import { ApiError } from "#/lib/errors.ts";
    import { outsideError, readOutside } from "#/lib/outside.ts";
    const schema = z.object({ a: z.number() });
    const read = async (response: Response) => readOutside(schema, response).catch((error) => [error.code, error.status, error.cause.name, error.cause.message.slice(0, 15)]);
    const own = new ApiError("forbidden");
    const text = new ReadableStream({ start: (it) => it.error(new DOMException("late", "TimeoutError")) });
    console.log("answer " + JSON.stringify([
      await read(Response.json({ a: 1 })),
      (await read(Response.json({ a: "1" }))).slice(0, 3),
      (await read(new Response("<html>"))).slice(0, 3),
      await read(Response.json({ a: 1 }, { status: 418 })),
      await read(new Response(text)),
      outsideError(own) === own,
      await readOutside(schema, new Response("", { status: 500 }), "The mail service").catch((error) => error.cause.message),
    ]));`,
  );
  expect(found).toStrictEqual([
    { a: 1 },
    ["upstream_error", 502, "ZodError"],
    ["upstream_error", 502, "SyntaxError"],
    ["upstream_error", 502, "Error", "It answered 418"],
    ["upstream_timeout", 504, "TimeoutError", "late"],
    true,
    "The mail service answered 500",
  ]);
});

test("an answer without a rule of its own is never stored, and only the whole key opens a door for programs", () => {
  expect.hasAssertions();
  const found = answers(
    ["errors", "log", "no-store", "other-sites", "record-id", "service-token"],
    `
    import { Hono } from "hono";
    import { streamSSE } from "hono/streaming";
    import { noStore } from "#/lib/no-store.ts";
    import { carriesToken } from "#/lib/service-token.ts";
    import { RECORD_ID, recordId } from "#/lib/record-id.ts";
    const app = new Hono().use(noStore)
      .get("/", (c) => c.text("one"))
      .get("/map", (c) => c.body("map", 200, { "cache-control": "private, max-age=60" }))
      .get("/stream", (c) => streamSSE(c, async (stream) => stream.writeSSE({ data: "one" })))
      .get("/broken", () => { throw new Error("broken"); })
      .onError((_, c) => c.text("broken", 500));
    const rule = async (address) => (await app.request(address)).headers.get("cache-control");
    const headers = ["Bearer key", "bearer key", "Bearer  key", "Bearer ke", "Bearer keys", "Bearer key x", "Bearer ", "key", "Basic key", undefined];
    const ids = ["65f0c0ffee65f0c0ffee65f0", "65F0C0FFEE65F0C0FFEE65F0", "65f0", "65f0c0ffee65f0c0ffee65fz", ""];
    console.log("answer " + JSON.stringify({
      rules: [await rule("/"), await rule("/map"), await rule("/stream"), await rule("/broken"), await rule("/gone")],
      opens: headers.map((header) => carriesToken(header, "key")),
      empty: carriesToken("Bearer ", ""),
      ids: ids.map((id) => [recordId.safeParse(id).success, RECORD_ID.test(id)]),
    }));`,
  );
  expect(found).toStrictEqual({
    rules: [
      "private, no-store",
      "private, max-age=60",
      "private, no-store",
      "private, no-store",
      "private, no-store",
    ],
    opens: [true, true, true, ...Array.from({ length: 7 }, () => false)],
    empty: false,
    ids: [true, true, false, false, false].map((is) => [is, is]),
  });
});

const PUBLIC = ["public-web", "timer"];
const FAKE_WEB = `
  import dns from "node:dns/promises";
  import { askPublic, NotPublicError } from "#/lib/public-web.ts";
  const names: Record<string, string[]> = {};
  const lookups: string[] = [];
  Object.assign(dns, { lookup: async (host: string) => {
    lookups.push(host);
    if (names[host] === undefined) throw new Error("no such name");
    return names[host].map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  } });
  const asked: any[] = [];
  let answer = async (url: URL, init: any): Promise<Response> => new Response("ok");
  globalThis.fetch = (async (url: URL, init: any) => { asked.push([url.href, init]); return answer(url, init); }) as typeof fetch;
  const ask = async (url: string, ms = 1000) => askPublic(new URL(url), { headers: { accept: "a" }, signal: AbortSignal.timeout(ms) }, async (response, last) => [last.href, response.status])
    .catch((error) => error instanceof NotPublicError ? "refused " + error.host : error.message);
`;

const REFUSED = [
  "http://127.0.0.1/",
  "http://127.0.0.1:8080/",
  "http://2130706433/",
  "http://0x7f.1/",
  "http://0177.0.0.1/",
  "https://10.1.2.3/",
  "https://172.31.0.1/",
  "https://192.168.1.1/",
  "http://169.254.169.254/latest/meta-data",
  "http://100.64.0.1/",
  "http://0.0.0.0/",
  "http://192.0.0.192/",
  "http://192.0.2.1/",
  "http://192.88.99.1/",
  "http://198.18.0.1/",
  "http://198.51.100.1/",
  "http://203.0.113.1/",
  "http://224.0.0.1/",
  "http://255.255.255.255/",
  "http://[::1]/",
  "http://[::]/",
  "http://[::ffff:127.0.0.1]/",
  "http://[::ffff:8.8.8.8]/",
  "http://[64:ff9b::7f00:1]/",
  "http://[2001::1]/",
  "http://[2001:db8::1]/",
  "http://[2002:7f00:1::]/",
  "http://[3fff::1]/",
  "http://[fd00::1]/",
  "http://[fe80::1]/",
  "http://[ff02::1]/",
  "ftp://93.184.215.14/",
  "file:///etc/passwd",
  "data:text/plain,a",
  "http://user@93.184.215.14/",
  "http://user:password@93.184.215.14/",
  "http://:password@93.184.215.14/",
  "http://93.184.215.14:22/",
  "http://93.184.215.14:6667/",
  "http://93.184.215.14:0/",
  "http://private.example/",
  "http://mixed.example/",
  "http://mixed6.example/",
  "http://mapped.example/",
  "http://empty.example/",
  "http://odd.example/",
  "http://zone.example/",
];

test("an address that is not public is never asked, neither first nor after a redirect", () => {
  expect.hasAssertions();
  const found = answers(
    PUBLIC,
    `${FAKE_WEB}
    Object.assign(names, {
      "private.example": ["10.0.0.1"], "mixed.example": ["93.184.215.14", "192.168.1.1"], "mixed6.example": ["2606:2800:21f::1", "fd00::1"],
      "mapped.example": ["::ffff:10.0.0.1"], "empty.example": [], "odd.example": ["fe80::1%eth0"], "zone.example": ["2606:2800:21f::1%eth0"], "shop.example": ["93.184.215.14"],
    });
    const refused = ${JSON.stringify(REFUSED)};
    const first = [];
    for (const url of refused) first.push(await ask(url));
    const before = asked.length;
    const later = [];
    for (const url of refused) {
      answer = async ({ pathname }) => pathname === "/start" ? new Response(null, { status: 302, headers: { location: url } }) : new Response("reached");
      later.push(await ask("https://shop.example/start"));
    }
    console.log("answer " + JSON.stringify({ first, before, later, after: asked.filter(([url]) => !url.endsWith("/start")).length }));`,
  );
  expect(found.first).toHaveLength(REFUSED.length);
  expect(
    [...found.first, ...found.later].filter(
      (each) => !String(each).startsWith("refused "),
    ),
  ).toStrictEqual([]);
  expect([found.before, found.after]).toStrictEqual([0, 0]);
});

const init = (host: string, serverName?: string) => ({
  headers: { accept: "a", host },
  redirect: "manual",
  proxy: false,
  decompress: false,
  keepalive: false,
  ...(serverName !== undefined && { tls: { serverName } }),
});

test("a public address is looked up once, and asked at the address that was checked, under its own name", () => {
  expect.hasAssertions();
  const found = answers(
    PUBLIC,
    `${FAKE_WEB}
    Object.assign(names, { "shop.example": ["93.184.215.14"], "six.example": ["2606:2800:21f::1"], "dot.example.": ["93.184.215.15"] });
    const results = [];
    for (const url of ["https://shop.example/a?b=1", "http://six.example:8080/", "https://dot.example./", "https://8.8.8.8/", "https://[2606:4700::1111]/"]) results.push(await ask(url));
    console.log("answer " + JSON.stringify({ results, lookups, asked: asked.map(([url, { signal, headers, ...init }]) => [url, { ...init, headers: Object.fromEntries(new Headers(headers)) }]) }));`,
  );
  expect(found.lookups).toStrictEqual([
    "shop.example",
    "six.example",
    "dot.example.",
  ]);
  expect(found.results).toStrictEqual([
    ["https://shop.example/a?b=1", 200],
    ["http://six.example:8080/", 200],
    ["https://dot.example./", 200],
    ["https://8.8.8.8/", 200],
    ["https://[2606:4700::1111]/", 200],
  ]);
  expect(found.asked).toStrictEqual([
    ["https://93.184.215.14/a?b=1", init("shop.example", "shop.example")],
    [
      "http://[2606:2800:21f::1]:8080/",
      init("six.example:8080", "six.example"),
    ],
    ["https://93.184.215.15/", init("dot.example.", "dot.example")],
    ["https://8.8.8.8/", init("8.8.8.8")],
    ["https://[2606:4700::1111]/", init("[2606:4700::1111]")],
  ]);
});

test("redirects end after 10, a next address answers for a dead or silent one, and the time limit holds", () => {
  expect.hasAssertions();
  const found = answers(
    PUBLIC,
    `${FAKE_WEB}
    Object.assign(names, { "hops.example": ["93.184.215.14"], "dead.example": ["93.184.215.20", "93.184.215.21"], "silent.example": ["93.184.215.30", "93.184.215.31"], "stuck.example": ["93.184.215.30"], "thai.example": ["93.184.215.14"] });
    const silent = async ({ signal }: any) => new Promise<Response>((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
    answer = async (url, init) => {
      if (url.hostname === "93.184.215.20") throw new TypeError("refused");
      if (url.hostname === "93.184.215.30") return silent(init);
      const left = Number(url.searchParams.get("left"));
      if (url.pathname === "/thai") return new Response(null, { status: 301, headers: { location: Buffer.from("/ไทย").toString("latin1") } });
      return left > 0 ? new Response(null, { status: 302, headers: { location: "?left=" + (left - 1) } }) : new Response("end");
    };
    const started = Date.now();
    const stuck = await ask("https://stuck.example/", 200);
    const waitedMs = Date.now() - started;
    console.log("answer " + JSON.stringify([
      await ask("https://hops.example/?left=10"), await ask("https://hops.example/?left=11"),
      await ask("https://dead.example/"), await ask("https://silent.example/", 5000), stuck, waitedMs < 1000, await ask("https://unknown.example/"),
      await ask("https://thai.example/thai"),
    ]));`,
  );
  expect(found).toStrictEqual([
    ["https://hops.example/?left=0", 200],
    "Too many redirects",
    ["https://dead.example/", 200],
    ["https://silent.example/", 200],
    "The operation timed out.",
    true,
    "The lookup failed",
    ["https://thai.example/%E0%B9%84%E0%B8%97%E0%B8%A2", 200],
  ]);
});

test("another website gets only harmless headers, a 3xx that is no redirect is the answer, and a caller's own host is replaced", () => {
  expect.hasAssertions();
  const found = answers(
    PUBLIC,
    `${FAKE_WEB}
    Object.assign(names, { "first.example": ["93.184.215.14"], "other.example": ["93.184.215.15"] });
    const moves: Record<string, string> = { "/same": "/end", "/away": "https://other.example/back", "/back": "https://first.example/end", "/plain": "http://first.example/end" };
    answer = async ({ pathname }) => {
      const status = Number(pathname.slice(1));
      if (status) return new Response(null, { status, headers: { location: "https://other.example/end" } });
      return moves[pathname] ? new Response(null, { status: 302, headers: { location: moves[pathname] } }) : new Response("end");
    };
    const headers = { Host: "evil.example", Authorization: "a", cookie: "c", "X-Api-Key": "k", Accept: "*/*", "user-agent": "u", range: "bytes=0-0" };
    const sent = async (path: string) => {
      asked.length = 0;
      await askPublic(new URL("https://first.example" + path), { headers, signal: AbortSignal.timeout(1000) }, async () => {});
      return asked.map(([, init]) => { const all = new Headers(init.headers); return [all.get("host"), [...all.keys()].filter((name) => name !== "host").sort().join(" ")]; });
    };
    const statuses = [];
    for (const status of [300, 301, 302, 303, 304, 305, 307, 308]) statuses.push((await ask("https://first.example/" + status))[1]);
    console.log("answer " + JSON.stringify({ same: await sent("/same"), away: await sent("/away"), plain: await sent("/plain"), statuses }));`,
  );
  const all = "accept authorization cookie range user-agent x-api-key";
  const harmless = "accept range user-agent";
  expect(found).toStrictEqual({
    same: [
      ["first.example", all],
      ["first.example", all],
    ],
    away: [
      ["first.example", all],
      ["other.example", harmless],
      ["first.example", harmless],
    ],
    plain: [
      ["first.example", all],
      ["first.example", harmless],
    ],
    statuses: [300, 200, 200, 200, 304, 305, 200, 200],
  });
});

test("an answer from the web ends at its highest size and its time limit, and nothing goes on after the work", () => {
  expect.hasAssertions();
  const cwd = project(
    [...OUTSIDE, ...PUBLIC],
    `${FAKE_WEB}
    import { outsideError } from "#/lib/outside.ts";
    Object.assign(names, { "shop.example": ["93.184.215.14", "93.184.215.15"] });
    const state = { cancelled: 0 };
    const chunk = new Uint8Array(1000);
    answer = async ({ pathname }, { signal }) => {
      if (pathname === "/endless") return new Response(new ReadableStream({ pull: (it) => it.enqueue(chunk), cancel: () => { state.cancelled += 1; } }));
      if (pathname === "/silent") return new Response(new ReadableStream({ start: (it) => { it.enqueue(chunk); signal.addEventListener("abort", () => it.error(signal.reason)); } }));
      if (pathname === "/odd") return Object.defineProperty(new Response("odd"), "status", { value: 999 });
      if (pathname === "/missing") return new Response("no", { status: 404, statusText: "Not Found" });
      if (pathname === "/empty") return new Response(null, { status: 204, headers: { "x-a": "1" } });
      return new Response(new Uint8Array(3000), { headers: { "content-type": "image/png" } });
    };
    const read = async (path: string, more = {}, ms = 1000) => askPublic(new URL("https://shop.example" + path), { headers: {}, signal: AbortSignal.timeout(ms), ...more },
      async (response) => [response.status, response.headers.get("content-type"), (await response.bytes()).length]).catch((error) => [error.message, outsideError(error).code]);
    const exact = await read("/a", { maxBytes: 3000 });
    const over = await read("/a", { maxBytes: 2999 });
    const endless = await read("/endless");
    const unread = await askPublic(new URL("https://shop.example/endless"), { headers: {}, signal: AbortSignal.timeout(1000), maxBytes: 0 }, async (response) => response.status);
    const others = [await read("/odd"), await read("/empty"), await read("/silent", {}, 50)];
    const copyOf = async (path: string) => askPublic(new URL("https://shop.example" + path), { headers: {}, signal: AbortSignal.timeout(1000) },
      async (response) => { const copy = response.clone(); return [response.status, response.ok, response.statusText, copy.status, copy.ok]; });
    const copies = [await copyOf("/missing"), await copyOf("/a"), await copyOf("/odd")];
    dns.lookup = (async () => new Promise(() => {})) as never;
    const lookup = await read("/a", {}, 50);
    console.log("answer " + JSON.stringify({ exact, over, endless, unread, others, copies, lookup, cancelled: state.cancelled, at: Date.now() }));`,
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 10_000,
  });
  const ended = Date.now();
  const { at, ...found } = answerIn(stdout, stderr);
  expect(found).toStrictEqual({
    exact: [200, "image/png", 3000],
    over: ["The answer is longer than 2999 bytes", "upstream_error"],
    endless: ["The answer is longer than 1000000 bytes", "upstream_error"],
    unread: 200,
    others: [
      [999, null, 3],
      [204, null, 0],
      ["The operation timed out.", "upstream_timeout"],
    ],
    copies: [
      [404, false, "Not Found", 404, false],
      [200, true, "", 200, true],
      [999, false, "", 599, false],
    ],
    lookup: ["The operation timed out.", "upstream_timeout"],
    cancelled: 2,
  });
  expect(ended - at, `It went on for ${ended - at} ms`).toBeLessThan(1000);
});

test("a copy that nobody reads, another address in the caller's hands, or a wrong size never changes how a call ends", () => {
  expect.hasAssertions();
  const found = answers(
    [...OUTSIDE, ...PUBLIC],
    `${FAKE_WEB}
    import { outsideError, readOutside } from "#/lib/outside.ts";
    const endless = new Response(new ReadableStream({ start: (it) => it.enqueue(new Uint8Array(1)) }), { status: 500 });
    endless.clone();
    const unread = await Promise.race([readOutside({ parse: (value) => value }, endless).catch((error) => error.code), Bun.sleep(500).then(() => "waits")]);
    Object.assign(names, { "first.example": ["93.184.215.14"], "other.example": ["93.184.215.15"], "two.example": ["93.184.215.20", "93.184.215.21"] });
    const url = new URL("https://first.example/start");
    const headers: Record<string, string> = { accept: "a", cookie: "c" };
    answer = async ({ pathname }) => {
      if (pathname !== "/start") return new Response("end");
      url.hostname = "other.example";
      headers["user-agent"] = "changed";
      return new Response(null, { status: 302, headers: { location: "https://other.example/end" } });
    };
    await askPublic(url, { headers, signal: AbortSignal.timeout(1000) }, async () => {});
    const sent = [...new Headers(asked.at(-1)[1].headers).keys()];
    const calls = asked.length;
    const wrong = [];
    for (const maxBytes of [NaN, Infinity, -1, 1.5]) wrong.push(await askPublic(new URL("https://first.example/"), { headers: {}, signal: AbortSignal.timeout(1000), maxBytes }, async () => "read").catch((error) => error.name));
    const wrongCalls = asked.length - calls;
    answer = async () => new Response("end");
    await askPublic(new URL("https://first.example/"), { headers: new Headers({ accept: "own" }) as never, signal: AbortSignal.timeout(1000) }, async () => {});
    const own = new Headers(asked.at(-1)[1].headers).get("accept");
    const lost = Promise.withResolvers<Response>();
    answer = async ({ hostname }, { signal }) => {
      if (hostname === "93.184.215.20") return lost.promise;
      lost.reject(new TypeError("reset"));
      return new Promise((_, no) => signal.addEventListener("abort", () => no(signal.reason)));
    };
    const late = await askPublic(new URL("https://two.example/"), { headers: {}, signal: AbortSignal.timeout(1700) }, async () => "read").catch((error) => outsideError(error).code);
    console.log("answer " + JSON.stringify({ unread, sent, wrong, wrongCalls, own, late }));`,
  );
  expect(found).toStrictEqual({
    unread: "upstream_error",
    sent: ["accept", "host"],
    wrong: Array.from({ length: 4 }, () => "RangeError"),
    wrongCalls: 0,
    own: "own",
    late: "upstream_timeout",
  });
});

const PROXIES = ["http_proxy", "https_proxy", "all_proxy"].flatMap((name) => [
  name,
  name.toUpperCase(),
]);

test("the certificate must be for the name that was asked, and a proxy in the settings is not used", () => {
  expect.hasAssertions();
  const cwd = project(
    PUBLIC,
    `
    import { askAt } from "#/lib/public-web.ts";
    const [key, cert] = [await Bun.file("key.pem").text(), await Bun.file("cert.pem").text()];
    const fetchOf = (request: Request) => new Response(request.headers.get("host")?.split(":")[0]);
    const secure = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: { key, cert }, fetch: fetchOf });
    const plain = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: fetchOf });
    const ask = async (url: string) => askAt(new URL(url), "127.0.0.1", { headers: { Host: "evil.example" }, signal: AbortSignal.timeout(5000) }).then(async (response) => response.text()).catch((error) => error.code);
    console.log("answer " + JSON.stringify([
      await ask("https://pictures.example:" + secure.port), await ask("https://other.example:" + secure.port), await ask("http://plain.example:" + plain.port),
      await askAt(new URL("http://localhost:" + plain.port), "2606:2800:21f::1%eth0", { headers: {}, signal: AbortSignal.timeout(5000) }).then(() => "reached", (error) => error.name),
      await askAt(new URL("http://plain.example:" + plain.port), "0x7f.1", { headers: {}, signal: AbortSignal.timeout(5000) }).then(() => "reached", (error) => error.name),
    ]));
    process.exit(0);`,
  );
  const made = spawnSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-noenc",
      "-days",
      "2",
      "-subj",
      "/CN=test",
      "-addext",
      "subjectAltName=DNS:pictures.example",
      "-keyout",
      "key.pem",
      "-out",
      "cert.pem",
    ],
    { cwd, encoding: "utf8" },
  );
  expect(made.status, made.stderr).toBe(0);
  for (const proxies of [
    {},
    Object.fromEntries(PROXIES.map((name) => [name, "http://127.0.0.1:1"])),
  ]) {
    const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
      cwd,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        NODE_EXTRA_CA_CERTS: path.join(cwd, "cert.pem"),
        ...proxies,
      },
    });
    expect(stdout.trim(), stderr).toBe(
      'answer ["pictures.example","ERR_TLS_CERT_ALTNAME_INVALID","plain.example","NotPublicError","NotPublicError"]',
    );
  }
});

test("redis gets its prefix once, and a Redis that is silent, absent or closed fails in time and never runs a command later", () => {
  expect.hasAssertions();
  const found = answers(
    ["create-once", "log", "open-redis", "timer"],
    `
    import { openRedis } from "#/lib/open-redis.ts";
    console.error = () => {};
    const seen: string[] = [];
    const state = { isSilent: false };
    const sockets = new Set<any>();
    const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { open(socket) { sockets.add(socket); }, data(socket, data) {
      for (const command of data.toString().split(/(?=\\*\\d+\\r\\n)/u)) {
        const words = command.split("\\r\\n").filter((word) => word !== "" && !/^[*$]\\d+$/u.test(word));
        const name = words[0]?.toLowerCase() ?? "";
        if (name === "hello") socket.write("%1\\r\\n$5\\r\\nproto\\r\\n:3\\r\\n");
        else if (name === "info") socket.write("$19\\r\\nredis_version:7.0.0\\r\\n");
        else if (name === "client") socket.write("+OK\\r\\n");
        else {
          seen.push(words.join(" "));
          if (!state.isSilent) socket.write("+OK\\r\\n");
        }
      }
    } } });
    const at = { name: "test", host: "127.0.0.1", port: server.port, timeoutMs: 300 };
    const failure = async (work: Promise<unknown>) => { const started = performance.now(); return work.then(() => "none", (error) => [error.message, performance.now() - started < 1500]); };
    const redis = openRedis({ ...at, keyPrefix: "app" });
    const first = await redis.run(async (client) => client.set("a", "1"));
    state.isSilent = true;
    const silent = await failure(redis.run(async (client) => client.get("b")));
    state.isSilent = false;
    for (const socket of sockets) socket.end();
    await Bun.sleep(400);
    const again = await redis.run(async (client) => client.set("c", "1"));
    redis.close();
    const closed = await failure(redis.run(async (client) => client.set("late", "1")));
    const absent = await failure(openRedis({ ...at, port: 1, keyPrefix: "" }).run(async (client) => client.set("late", "1")));
    await Bun.sleep(400);
    let wrong = "";
    try { openRedis({ ...at, keyPrefix: "a b" }); } catch (error) { wrong = (error as Error).message; }
    console.log("answer " + JSON.stringify({ first, again, prefix: redis.keyPrefix, silent, closed, absent, seen, wrong }));`,
  );
  expect(found.first).toBe("OK");
  expect(found.again).toBe("OK");
  expect(found.prefix).toBe("app:");
  expect(found.silent).toStrictEqual(["Command timed out", true]);
  for (const [message, isInTime] of [found.closed, found.absent]) {
    expect(message).toMatch(/writeable|closed/u);
    expect(isInTime).toBe(true);
  }
  expect(found.seen).toStrictEqual(["set app:a 1", "get app:b", "set app:c 1"]);
  expect(found.wrong).toMatch(/key prefix/u);
});

const FAKE_REDIS = `
  import { openRedis } from "#/lib/open-redis.ts";
  console.error = () => {};
  const state = { connections: 0, silentUntil: 0, delayMs: 0, commands: 0, info: "redis_version:7.0.0" };
  const sockets = new Set<any>();
  const listen = (port = 0) => Bun.listen({ hostname: "127.0.0.1", port, socket: { open(socket: any) { sockets.add(socket); state.connections += 1; socket.data = state.connections; }, data(socket: any, data) {
    if (socket.data <= state.silentUntil) return;
    for (const command of data.toString().split(/(?=\\*\\d+\\r\\n)/u)) {
      const words = command.split("\\r\\n").filter((word) => word !== "" && !/^[*$]\\d+$/u.test(word));
      const name = words[0]?.toLowerCase() ?? "";
      if (name === "hello") socket.write("%1\\r\\n$5\\r\\nproto\\r\\n:3\\r\\n");
      else if (name === "info") socket.write("$" + state.info.length + "\\r\\n" + state.info + "\\r\\n");
      else if (name === "subscribe") socket.write(">3\\r\\n$9\\r\\nsubscribe\\r\\n$1\\r\\nc\\r\\n:1\\r\\n");
      else if (name === "client") socket.write("+OK\\r\\n");
      else {
        state.commands += 1;
        setTimeout(() => socket.write("+OK\\r\\n"), state.delayMs);
      }
    }
  } } });
  const server = listen();
  const at = { name: "test", host: "127.0.0.1", port: server.port, keyPrefix: "", timeoutMs: 200 };
  const set = async (redis: ReturnType<typeof openRedis>) => redis.run(async (client) => client.set("a", "1")).catch((error) => error.message);
`;

test("redis opens a new connection when one goes silent, but keeps one that is idle, slow or subscribed", () => {
  expect.hasAssertions();
  const found = answers(
    ["create-once", "log", "open-redis", "timer"],
    `${FAKE_REDIS}
    const redis = openRedis(at);
    const first = await set(redis);
    await Bun.sleep(700);
    state.delayMs = 300;
    const slow = await set(redis);
    await Bun.sleep(300);
    state.delayMs = 150;
    const blocked = await redis.run(async (client) => client.blpop("a", 0.15));
    await redis.run(async (client) => client.subscribe("c"));
    await Bun.sleep(700);
    const kept = state.connections;
    state.silentUntil = kept;
    state.delayMs = 0;
    const silent = openRedis({ ...at });
    state.silentUntil = 0;
    await set(silent);
    const before = state.connections;
    state.silentUntil = before;
    const lost = await set(silent);
    await Bun.sleep(600);
    const back = await set(silent);
    state.silentUntil = state.connections + 1;
    const never = openRedis(at);
    await set(never);
    await Bun.sleep(1000);
    const later = await set(never);
    console.log("answer " + JSON.stringify({ first, slow, blocked, kept, lost, back, later, opened: state.connections - before }));`,
  );
  expect(found).toStrictEqual({
    first: "OK",
    slow: "Command timed out",
    blocked: "OK",
    kept: 1,
    lost: "Command timed out",
    back: "OK",
    later: "OK",
    opened: 3,
  });
});

test("a command waits shortly for a connection that comes back, and fails at once when Redis stays away", async () => {
  expect.hasAssertions();
  const { redis } = await reservePorts({ redis: 20_750 });
  const found = answers(
    ["create-once", "log", "open-redis", "timer"],
    `${FAKE_REDIS}
    const drop = () => { for (const socket of sockets) socket.end(); sockets.clear(); };
    const timed = async (work: Promise<unknown>) => { const started = performance.now(); return [await work, performance.now() - started] as const; };
    const redis = openRedis({ ...at, timeoutMs: 2000 });
    const one = async () => redis.run(async (client) => client.set("a", "1")).catch((error) => error.message);
    await one();
    const short = [];
    for (const delay of [5, 10, 20, 45]) {
      drop();
      await Bun.sleep(delay);
      short.push(await one());
      await Bun.sleep(100);
    }
    drop();
    const instant = await Promise.all(Array.from({ length: 50 }, one));
    const waited = instant.filter((message) => message === "OK").length >= 40 || instant;
    const seen = state.commands;
    state.delayMs = 300;
    const flying = one();
    for (let turn = 0; turn < 100 && state.commands === seen; turn += 1) await Bun.sleep(5);
    drop();
    const lost = await flying;
    state.delayMs = 0;
    await one();
    const again = state.commands - seen;
    server.stop(true);
    await Bun.sleep(20);
    const first = await Promise.all([timed(one()), timed(one()), timed(one())]);
    const later = [];
    for (let turn = 0; turn < 12; turn += 1) { later.push(await timed(one())); await Bun.sleep(60); }
    const third = listen();
    const brief = openRedis({ ...at, port: third.port, timeoutMs: 100 });
    await set(brief);
    third.stop(true);
    await Bun.sleep(5);
    const pageStarted = performance.now();
    for (let read = 0; read < 8; read += 1) await set(brief);
    const page = performance.now() - pageStarted < 200;
    brief.close();
    const fourth = listen(${redis});
    const patient = openRedis({ ...at, port: fourth.port, timeoutMs: 2000 });
    await set(patient);
    fourth.stop(true);
    await Bun.sleep(5);
    setTimeout(() => listen(fourth.port), 30);
    const back = await set(patient);
    const other = listen();
    const closing = openRedis({ ...at, port: other.port, timeoutMs: 2000 });
    await set(closing);
    other.stop(true);
    await Bun.sleep(20);
    const waiting = timed(set(closing));
    await Bun.sleep(20);
    closing.close();
    const closed = await waiting;
    const within = (list: (readonly [unknown, number])[], low: number, high: number) => list.every(([message, ms]) => message !== "OK" && ms >= low && ms < high) || list;
    console.log("answer " + JSON.stringify({ short, waited, lost: lost !== "OK", again, first: within(first, 150, 500), later: within(later, 0, 100), page, back, closed: within([closed], 10, 100) }));`,
  );
  expect(found).toStrictEqual({
    short: Array.from({ length: 4 }, () => "OK"),
    waited: true,
    lost: true,
    again: 2,
    first: true,
    later: true,
    page: true,
    back: "OK",
    closed: true,
  });
});

test("a Redis that is closed fails at once and lets the process end", () => {
  expect.hasAssertions();
  const cwd = project(
    ["create-once", "log", "open-redis", "timer"],
    `${FAKE_REDIS}
    const redis = openRedis({ ...at, timeoutMs: 5000 });
    await set(redis);
    redis.close();
    state.silentUntil = Number.POSITIVE_INFINITY;
    const early = openRedis({ ...at, timeoutMs: 5000 });
    const started = performance.now();
    const waiting = set(early);
    early.close();
    const message = await waiting;
    const waitedMs = performance.now() - started;
    server.stop(true);
    console.log("answer " + JSON.stringify([message, waitedMs < 500, Date.now()]));`,
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 15_000,
  });
  const ended = Date.now();
  const [message, isQuick, at] = answerIn(stdout, stderr);
  expect(message).toMatch(/writeable|closed/u);
  expect(isQuick).toBe(true);
  expect(ended - at, `It went on for ${ended - at} ms`).toBeLessThan(1000);
});

test("a Redis that moves its data keeps the time limit, and closing twice or while it loads lets the process end", () => {
  expect.hasAssertions();
  const cwd = project(
    ["create-once", "log", "open-redis", "timer"],
    `${FAKE_REDIS}
    state.delayMs = 600;
    const moving = openRedis(at);
    await moving.run(async () => {});
    for (const socket of sockets) socket.write(">4\\r\\n$9\\r\\nMIGRATING\\r\\n:1\\r\\n:10\\r\\n$1\\r\\n0\\r\\n");
    await Bun.sleep(20);
    const moved = await set(moving);
    moving.close();
    await Bun.sleep(100);
    moving.close();
    state.info = "loading:1\\r\\nloading_eta_seconds:3";
    const loading = openRedis(at);
    await Bun.sleep(100);
    loading.close();
    server.stop(true);
    console.log("answer " + JSON.stringify([moved, Date.now()]));`,
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 15_000,
  });
  const ended = Date.now();
  const [moved, at] = answerIn(stdout, stderr);
  expect(moved).toBe("Command timed out");
  expect(ended - at, `It went on for ${ended - at} ms`).toBeLessThan(1000);
});

test("closing is quick with a long time limit, also when Redis loads, or never closes its own side", () => {
  expect.hasAssertions();
  const names = ["create-once", "log", "open-redis", "timer"];
  const waitedMs = answers(
    names,
    `${FAKE_REDIS}
    import { createServer } from "node:net";
    const replies: Record<string, string> = { hello: "%1\\r\\n$5\\r\\nproto\\r\\n:3\\r\\n", client: "+OK\\r\\n", info: "$19\\r\\nredis_version:7.0.0\\r\\n" };
    const deaf = createServer({ allowHalfOpen: true }, (socket) => {
      socket.on("error", () => {});
      socket.on("data", (data) => { for (const [name] of data.toString().matchAll(/(?<=\\r\\n)(?:hello|client|info)(?=\\r\\n)/giu)) socket.write(replies[name.toLowerCase()] ?? ""); });
    });
    await new Promise<void>((resolve) => deaf.listen(0, "127.0.0.1", resolve));
    const redis = openRedis({ ...at, port: (deaf.address() as any).port, timeoutMs: 5000 });
    const waiting = set(redis);
    await Bun.sleep(200);
    const started = performance.now();
    redis.close();
    const message = await waiting;
    if (message !== "Connection is closed.") throw new Error(message);
    console.log("answer " + (performance.now() - started));`,
  );
  expect(waitedMs, `The command waited ${waitedMs} ms`).toBeLessThan(1000);
  const cwd = project(
    names,
    `${FAKE_REDIS}
    state.info = "loading:1\\r\\nloading_eta_seconds:60";
    const redis = openRedis({ ...at, timeoutMs: 5000 });
    await Bun.sleep(100);
    redis.close();
    server.stop(true);
    console.log("answer " + Date.now());`,
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH },
    timeout: 15_000,
  });
  const ended = Date.now();
  const lingeredMs = ended - answerIn(stdout, stderr);
  expect(lingeredMs, `The process went on for ${lingeredMs} ms`).toBeLessThan(
    1000,
  );
});

test("what is made once is kept, also when it is nothing, and a failure is forgotten", () => {
  expect.hasAssertions();
  const found = answers(
    ["create-once", "random-token"],
    `
    import { createOnce } from "#/lib/create-once.ts";
    import { randomToken } from "#/lib/random-token.ts";
    const counts = { nothing: 0, broken: 0, late: 0 };
    const nothing = createOnce(() => { counts.nothing += 1; return undefined; });
    nothing(); nothing();
    const broken = createOnce(() => { counts.broken += 1; if (counts.broken === 1) throw new Error("no"); return counts.broken; });
    let thrown = 0;
    try { broken(); } catch { thrown += 1; }
    broken(); broken();
    const late = createOnce(async () => { counts.late += 1; const turn = counts.late; await Bun.sleep(5); if (turn === 1) throw new Error("no"); return turn; });
    const fails = async () => late().catch(async () => late());
    const all = await Promise.all([fails(), fails(), fails()]);
    const last = await late();
    const forgotten = [await late.forget(), late.forget(), await late()];
    const tokens = [randomToken(), randomToken(6)];
    const refused = [0, -1, 1.5, NaN, Infinity, 2 ** 32].map((bytes) => { try { return randomToken(bytes); } catch (error) { return (error as Error).name; } });
    console.log("answer " + JSON.stringify({ counts, thrown, all, last, forgotten, refused, tokens: tokens.map((token) => [token.length, /^[\\w-]+$/u.test(token)]) }));`,
  );
  expect(found).toStrictEqual({
    counts: { nothing: 1, broken: 2, late: 3 },
    thrown: 1,
    all: [2, 2, 2],
    last: 2,
    forgotten: [2, null, 3],
    refused: Array.from({ length: 6 }, () => "RangeError"),
    tokens: [
      [43, true],
      [8, true],
    ],
  });
});
