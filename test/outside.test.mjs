import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { tree } from "./tree.mjs";

const SHARED = join(import.meta.dirname, "../src/shared");

function project(t, names, code) {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(join(import.meta.dirname, "../dev/example-lib/error-codes.ts"), "utf8"),
    ...Object.fromEntries(names.map((name) => [`lib/${name}.ts`, readFileSync(join(SHARED, `${name}.ts`), "utf8")])),
    "run.ts": code,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  return cwd;
}

function answers(t, names, code, env = {}) {
  const cwd = project(t, names, `${code}\nprocess.exit(0);`);
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, ...env } });
  const line = stdout.split("\n").find((each) => each.startsWith("answer "));
  assert.ok(line, `${stdout}\n${stderr}`);
  return JSON.parse(line.slice("answer ".length));
}

const OUTSIDE = ["errors", "json", "log", "outside"];

test("an outside call always has a time limit, also while the answer is read, and refuses a redirect unless it is asked to follow", (t) => {
  const found = answers(t, OUTSIDE, `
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
    }));`);
  assert.deepEqual(found, {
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

test("an answer of an outside service is checked, and any failure names the service's fault and keeps the reason", (t) => {
  const found = answers(t, OUTSIDE, `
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
    ]));`);
  assert.deepEqual(found, [
    { a: 1 },
    ["upstream_error", 502, "ZodError"],
    ["upstream_error", 502, "SyntaxError"],
    ["upstream_error", 502, "Error", "It answered 418"],
    ["upstream_timeout", 504, "TimeoutError", "late"],
    true,
  ]);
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
];

test("an address that is not public is never asked, neither first nor after a redirect", (t) => {
  const found = answers(t, PUBLIC, `${FAKE_WEB}
    Object.assign(names, {
      "private.example": ["10.0.0.1"], "mixed.example": ["93.184.215.14", "192.168.1.1"], "mixed6.example": ["2606:2800:21f::1", "fd00::1"],
      "mapped.example": ["::ffff:10.0.0.1"], "empty.example": [], "odd.example": ["fe80::1%eth0"], "shop.example": ["93.184.215.14"],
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
    console.log("answer " + JSON.stringify({ first, before, later, after: asked.filter(([url]) => !url.endsWith("/start")).length }));`);
  assert.equal(found.first.length, REFUSED.length);
  assert.deepEqual([...found.first, ...found.later].filter((each) => !each.startsWith("refused ")), []);
  assert.deepEqual([found.before, found.after], [0, 0]);
});

test("a public address is looked up once, and asked at the address that was checked, under its own name", (t) => {
  const found = answers(t, PUBLIC, `${FAKE_WEB}
    Object.assign(names, { "shop.example": ["93.184.215.14"], "six.example": ["2606:2800:21f::1"], "dot.example.": ["93.184.215.15"] });
    const results = [];
    for (const url of ["https://shop.example/a?b=1", "http://six.example:8080/", "https://dot.example./", "https://8.8.8.8/", "https://[2606:4700::1111]/"]) results.push(await ask(url));
    console.log("answer " + JSON.stringify({ results, lookups, asked: asked.map(([url, { signal, ...init }]) => [url, init]) }));`);
  const init = (host, serverName) => ({
    headers: { accept: "a", host },
    redirect: "manual",
    proxy: false,
    decompress: false,
    keepalive: false,
    ...(serverName && { tls: { serverName } }),
  });
  assert.deepEqual(found.lookups, ["shop.example", "six.example", "dot.example."]);
  assert.deepEqual(found.results, [
    ["https://shop.example/a?b=1", 200],
    ["http://six.example:8080/", 200],
    ["https://dot.example./", 200],
    ["https://8.8.8.8/", 200],
    ["https://[2606:4700::1111]/", 200],
  ]);
  assert.deepEqual(found.asked, [
    ["https://93.184.215.14/a?b=1", init("shop.example", "shop.example")],
    ["http://[2606:2800:21f::1]:8080/", init("six.example:8080", "six.example")],
    ["https://93.184.215.15/", init("dot.example.", "dot.example")],
    ["https://8.8.8.8/", init("8.8.8.8")],
    ["https://[2606:4700::1111]/", init("[2606:4700::1111]")],
  ]);
});

test("redirects end after 10, a next address answers for a dead or silent one, and the time limit holds", (t) => {
  const found = answers(t, PUBLIC, `${FAKE_WEB}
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
    ]));`);
  assert.deepEqual(found, [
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

const PROXIES = ["http_proxy", "https_proxy", "all_proxy"].flatMap((name) => [name, name.toUpperCase()]);

test("the certificate must be for the name that was asked, and a proxy in the settings is not used", (t) => {
  const cwd = project(t, PUBLIC, `
    import { askAt } from "#/lib/public-web.ts";
    const [key, cert] = [await Bun.file("key.pem").text(), await Bun.file("cert.pem").text()];
    const fetchOf = (request: Request) => new Response(request.headers.get("host")?.split(":")[0]);
    const secure = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: { key, cert }, fetch: fetchOf });
    const plain = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: fetchOf });
    const ask = async (url: string) => askAt(new URL(url), "127.0.0.1", { headers: {}, signal: AbortSignal.timeout(5000) }).then(async (response) => response.text()).catch((error) => error.code);
    console.log("answer " + JSON.stringify([
      await ask("https://pictures.example:" + secure.port), await ask("https://other.example:" + secure.port), await ask("http://plain.example:" + plain.port),
    ]));
    process.exit(0);`);
  const made = spawnSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-noenc", "-days", "2", "-subj", "/CN=test", "-addext", "subjectAltName=DNS:pictures.example", "-keyout", "key.pem", "-out", "cert.pem"], { cwd, encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  for (const proxies of [{}, Object.fromEntries(PROXIES.map((name) => [name, "http://127.0.0.1:1"]))]) {
    const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, NODE_EXTRA_CA_CERTS: join(cwd, "cert.pem"), ...proxies } });
    assert.equal(stdout.trim(), 'answer ["pictures.example","ERR_TLS_CERT_ALTNAME_INVALID","plain.example"]', stderr);
  }
});

test("Redis gets its prefix once, and a Redis that is silent, absent or closed fails in time and never runs a command later", (t) => {
  const found = answers(t, ["log", "open-redis", "timer"], `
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
    console.log("answer " + JSON.stringify({ first, again, prefix: redis.keyPrefix, silent, closed, absent, seen, wrong }));`);
  assert.equal(found.first, "OK");
  assert.equal(found.again, "OK");
  assert.equal(found.prefix, "app:");
  assert.deepEqual(found.silent, ["Command timed out", true]);
  for (const [message, isInTime] of [found.closed, found.absent]) {
    assert.match(message, /writeable|closed/u);
    assert.ok(isInTime);
  }
  assert.deepEqual(found.seen, ["set app:a 1", "get app:b", "set app:c 1"]);
  assert.match(found.wrong, /key prefix/u);
});

test("what is made once is kept, also when it is nothing, and a failure is forgotten", (t) => {
  const found = answers(t, ["create-once", "random-token"], `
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
    console.log("answer " + JSON.stringify({ counts, thrown, all, last, forgotten, tokens: tokens.map((token) => [token.length, /^[\\w-]+$/u.test(token)]) }));`);
  assert.deepEqual(found, {
    counts: { nothing: 1, broken: 2, late: 3 },
    thrown: 1,
    all: [2, 2, 2],
    last: 2,
    forgotten: [2, null, 3],
    tokens: [[43, true], [8, true]],
  });
});
