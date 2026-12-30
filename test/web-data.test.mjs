import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { tree } from "./tree.mjs";

const SHARED = join(import.meta.dirname, "../src/shared");
const FASTER = "const slow = globalThis.setTimeout; globalThis.setTimeout = (run, ms) => slow(run, ms / 100);";

async function run(t, code) {
  const files = readdirSync(SHARED).filter((name) => name.endsWith(".ts")).map((name) => [`lib/${name}`, readFileSync(join(SHARED, name), "utf8")]);
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "faster.ts": FASTER,
    ...Object.fromEntries(files),
    "run.ts": `import "./faster.ts";\n${code}`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const child = spawn("bun", ["run.ts"], { cwd });
  const said = { out: "", err: "" };
  child.stdout.on("data", (part) => { said.out += part; });
  child.stderr.on("data", (part) => { said.err += part; });
  await new Promise((resolve) => { child.on("close", resolve); });
  const line = said.out.split("\n").find((each) => each.startsWith("RESULT "));
  assert.ok(line, said.err + said.out);
  return { result: JSON.parse(line.slice("RESULT ".length)), log: said.err };
}

const CLIENT = `
  import { hc } from "hono/client";
  import { createApiClient, createApiFetch, read } from "#/lib/api-client.ts";
  import { mutationDefaults, queryDefaults } from "#/lib/query-defaults.ts";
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
      return { name: error.name, status: error.status, code: error.code, details: error.details, isRefusal: error.isRefusal, again: queryDefaults.retry(0, error), third: queryDefaults.retry(1, error) };
    }
  };
  const say = (result) => { console.log("RESULT " + JSON.stringify(result)); process.exit(0); };
`;

test("the shared client reads an answer, and gives one kind of error for everything else", async (t) => {
  const { result } = await run(t, `${CLIENT}
    const result = {};
    for (const name of ["notes", "empty", "refused", "broken", "late", "text", "not-json"]) result[name] = await outcome(() => client.api[name].$get());
    result.savedBroken = await outcome(() => client.api.broken.$post({ json: {} }));
    const gone = createApiClient(hc, { address: "http://127.0.0.1:1" });
    result.repeats = mutationDefaults.retry;
    result.asRequest = await createApiFetch({ address: "" })(new Request("http://127.0.0.1:1/api/notes", { method: "POST" })).catch(({ mayRepeat }) => mayRepeat);
    result.gone = await outcome(() => gone.api.notes.$get());
    result.saveGone = await outcome(() => gone.api.notes.$post({ json: {} }));
    say(result);`);
  const failed = (more) => ({ name: "RequestError", isRefusal: false, again: false, third: false, ...more });
  assert.deepEqual(result, {
    notes: { ok: { items: [1] } },
    empty: { ok: null },
    refused: failed({ status: 409, code: "conflict", details: { left: 1 }, isRefusal: true }),
    broken: failed({ status: 500, code: "internal", details: { left: 1 }, again: true }),
    late: failed({ status: 504, code: "upstream_timeout", details: { left: 1 } }),
    repeats: false,
    asRequest: false,
    text: failed({ status: 502, code: "upstream_error", again: true }),
    "not-json": failed({ code: "upstream_error", again: true }),
    savedBroken: failed({ status: 500, code: "internal", details: { left: 1 } }),
    gone: failed({ code: "upstream_error", again: true }),
    saveGone: failed({ code: "upstream_error" }),
  });
});

test("an id cannot change which address the shared client asks", async (t) => {
  const { result } = await run(t, `${CLIENT}
    const one = client.api.notes[":id"].parts[":part?"];
    const result = {};
    for (const id of ["a/b", "../admin", "a?b=1", "a#b", "ไทย", "$&", ":part", "%2e%2e", "..", ".", ""]) result[id] = await outcome(() => one.$get({ param: { id, part: undefined }, query: { q: "x" } }));
    result.path = client.api.notes[":id"].$path({ param: { id: "a/b" } });
    result.asked = asked.length;
    say(result);`);
  const at = (id) => ({ ok: { path: `/api/notes/${id}/parts?q=x` } });
  const refused = { name: "RequestError", status: 404, code: "not_found", isRefusal: true, again: false, third: false };
  assert.deepEqual(result, {
    "a/b": at("a%2Fb"), "../admin": at("..%2Fadmin"), "a?b=1": at("a%3Fb%3D1"), "a#b": at("a%23b"), "ไทย": at("%E0%B9%84%E0%B8%97%E0%B8%A2"),
    "$&": at("%24%26"), ":part": at("%3Apart"), "%2e%2e": at("%252e%252e"), "..": refused, ".": refused, "": refused,
    path: "/api/notes/a%2Fb", asked: 8,
  });
});

test("a silent API ends the wait once, a named address may take longer, and a stream has no end", async (t) => {
  const { result } = await run(t, `${CLIENT}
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
  const late = { name: "RequestError", code: "upstream_timeout", isRefusal: false, again: false, third: false };
  assert.deepEqual([readEnd, saveEnd], [late, late]);
  assert.ok(readMs >= 145 && saveMs >= 245 && saveMs < 2000, `${readMs} ${saveMs}`);
  assert.equal(result.stalls.code, "upstream_timeout");
  assert.deepEqual(result.slow, { ok: { slow: true } });
  assert.deepEqual(result.plain, { slow: true });
  assert.equal(result.stream, "data: a\n\ndata: b\n\n");
  assert.deepEqual([result.left.name, result.left.again], ["AbortError", false]);
  assert.equal(result.saves, 1);
});

test("a finished answer leaves no timer and no listener behind", async (t) => {
  const from = performance.now();
  const { result } = await run(t, `${CLIENT}
    const patient = createApiClient(hc, { address: server.url.origin, slower: { "GET /api/notes": 3_000_000 } });
    const { signal } = new AbortController();
    const count = { added: 0, removed: 0 };
    const { addEventListener, removeEventListener } = signal;
    signal.addEventListener = (...all) => { count.added += 1; addEventListener.apply(signal, all); };
    signal.removeEventListener = (...all) => { count.removed += 1; removeEventListener.apply(signal, all); };
    await read(patient.api.notes.$get({}, { init: { signal } }));
    await server.stop(true);
    console.log("RESULT " + JSON.stringify(count));`);
  assert.deepEqual(result, { added: 1, removed: 1 });
  assert.ok(performance.now() - from < 20_000);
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
  const settings = { apiUrl: () => api.url.origin + "/", allowed: ["/api/notes/*", "/api/me", "/api/teams/*/notes", "/mcp", "/api/tasks:batch", "/api/@me", "/api/a b"], cookies: ["session"] };
  const serve = (more = {}) => { const door = openDoor({ ...settings, ...more }); return Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: door }); };
  const web = serve({ headers: ["x-ours", "Cookie", "Set-Cookie", "cache-control"], addHeaders: () => ({ "x-added": "1" }) });
  const small = serve({ maxBodyBytes: 10 });
  const dead = serve({ apiUrl: () => "http://127.0.0.1:1" });
  const ask = async (path, init = {}, from = web) => {
    const answer = await fetch(from.url.origin + path, { redirect: "manual", ...init });
    return { status: answer.status, headers: Object.fromEntries(answer.headers), cookies: answer.headers.getSetCookie(), body: await answer.text() };
  };
  const say = (result) => { console.log("RESULT " + JSON.stringify(result)); process.exit(0); };
`;

test("no answer of the shared door may be stored, and only named headers and cookies pass", async (t) => {
  const { result, log } = await run(t, `${DOOR}
    const result = { storable: await ask("/api/notes/storable?a=1&b=%2F".replace("?a=1&b=%2F", ""), { headers: { cookie: "session=s; tracking=t;  session=s2", authorization: "Bearer x", origin: "http://shop.test", "sec-fetch-site": "cross-site", "x-ours": "o", "x-forwarded-for": "1.2.3.4", "x-other": "x" } }) };
    result.sent = asked.at(-1).headers;
    result.all = [];
    for (const [path, init, from] of [["/api/notes/moved"], ["/api/notes/empty"], ["/api/notes/stream"], ["/api/notes/zipped"], ["/api/secret"], ["/api/notes", { method: "PUT" }], ["/api/notes", {}, dead], ["/api/notes", { method: "POST", body: "12345678901" }, small], ["/api/notes/silent"]]) {
      const answer = await ask(path, init, from);
      result.all.push([answer.status, answer.headers["cache-control"], answer.body.startsWith("{") ? JSON.parse(answer.body).error.code : answer.body, answer.headers.location]);
    }
    say(result);`);
  const { storable, sent, all } = result;
  assert.deepEqual(Object.keys(storable.headers).filter((name) => !["date", "content-length", "transfer-encoding"].includes(name)).sort(), ["cache-control", "content-type", "set-cookie", "x-ours"]);
  assert.equal(storable.headers["cache-control"], "private, no-store");
  assert.deepEqual(storable.cookies, ["session=new; HttpOnly"]);
  assert.equal(sent.cookie, "session=s; session=s2");
  assert.deepEqual([sent.origin, sent["sec-fetch-site"], sent["x-ours"], sent["x-added"]], ["http://shop.test", "cross-site", "o", "1"]);
  for (const name of ["authorization", "x-forwarded-for", "x-other"]) assert.ok(!(name in sent), name);
  const never = "private, no-store";
  assert.deepEqual(all, [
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
  assert.match(log, /the door dropped a cookie/u);
  assert.match(log, /"route":"\/api\/notes\/\*"/u);
  assert.doesNotMatch(log, /silent|127\.0\.0\.1/u);
});

test("the shared door opens only the named addresses, however they are written", async (t) => {
  const { result } = await run(t, `${DOOR}
    const door = openDoor(settings);
    const status = async (path) => { const before = asked.length; const answer = await door(new Request("http://web.test" + path)); return [answer.status, asked.length > before ? asked.at(-1).path : null]; };
    const result = {};
    for (const path of ["/mcp", "/api/tasks:batch", "/api/tasks%3Abatch", "/api/@me", "/api/a%20b", "/api/notes", "/api/notes/1/parts?q=%2F..", "/api/%6eotes", "/api/me", "/api/teams/7/notes", "/api/notes/a%2Fb", "/api/notes/%252e%252e/x",
      "/", "/mcp/a", "/api", "/api/", "/api/sessions", "/api/notes-secret", "/api/me/more", "/api/teams/7", "/api/teams/7/notes/1", "/api//notes", "/api/notes/", "/api/notes/../sessions", "/api/notes/%2e%2e/sessions", "/api/notes%2F..%2Fsessions", "/api/notes%2f1", "/API/notes", "/x/api/notes", "/api/%", "//api/notes", "/api/notes\\\\..\\\\sessions", "/health"]) result[path] = await status(path);
    say(result);`);
  assert.deepEqual(result, {
    "/mcp": [200, "/mcp"], "/api/tasks:batch": [200, "/api/tasks:batch"], "/api/tasks%3Abatch": [200, "/api/tasks:batch"], "/api/@me": [200, "/api/@me"], "/api/a%20b": [200, "/api/a%20b"], "/api/notes": [200, "/api/notes"], "/api/notes/1/parts?q=%2F..": [200, "/api/notes/1/parts?q=%2F.."], "/api/%6eotes": [200, "/api/notes"], "/api/me": [200, "/api/me"],
    "/api/teams/7/notes": [200, "/api/teams/7/notes"], "/api/notes/a%2Fb": [200, "/api/notes/a%2Fb"], "/api/notes/%252e%252e/x": [200, "/api/notes/%252e%252e/x"],
    ...Object.fromEntries(["/", "/mcp/a", "/api", "/api/", "/api/sessions", "/api/notes-secret", "/api/me/more", "/api/teams/7", "/api/teams/7/notes/1", "/api//notes", "/api/notes/", "/api/notes/../sessions", "/api/notes/%2e%2e/sessions", "/api/notes%2F..%2Fsessions", "/api/notes%2f1", "/API/notes", "/x/api/notes", "/api/%", "//api/notes", "/api/notes\\..\\sessions", "/health"].map((path) => [path, [404, null]])),
  });
});

test("the shared door sends a change once and whole, also when the API or the visitor leaves", async (t) => {
  const { result } = await run(t, `${DOOR}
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
    const large = await ask("/api/notes", { method: "POST", body: text, headers: { "content-type": "text/plain" } });
    const result = { large: [large.status, asked.at(-1).body === text] };
    result.small = (await ask("/api/notes", { method: "POST", body: "1234567890" }, small)).status;
    result.wholeSmall = asked.at(-1).body;
    result.chunked = (await ask("/api/notes", { method: "POST", duplex: "half", body: new ReadableStream({ start: (c) => { c.enqueue("123456"); c.enqueue("7890123"); c.close(); } }) }, small)).status;
    result.askedAfterChunked = asked.length;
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
    result.pieces = (await openDoor({ ...settings, maxBodyBytes: 100_000 })(new Request("http://web.test/api/notes", { method: "POST", body: pieces, duplex: "half" }))).status;
    result.quick = performance.now() - start < 1500;
    say(result);`);
  assert.deepEqual(result, { large: [200, true], small: 200, wholeSmall: "1234567890", chunked: 413, askedAfterChunked: 2, late: 504, silent: 1, first: 200, second: 502, got: [1, 2], visit: "AbortError", left: ["/api/notes/silent"], pieces: 200, quick: true });
});
