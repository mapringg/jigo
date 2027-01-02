import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { randomToken } from "../../src/shared/random-token.ts";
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
    console.log("answer " + JSON.stringify({ first, before, later, after: asked.filter(([url]) => !url.endsWith("/start")).length, ways: [...new Set(asked.map(([, { redirect, proxy }]) => redirect + " " + proxy))] }));`,
  );
  expect(found.first).toHaveLength(REFUSED.length);
  expect(
    [...found.first, ...found.later].filter(
      (each) => !String(each).startsWith("refused "),
    ),
  ).toStrictEqual([]);
  expect([found.before, found.after]).toStrictEqual([0, 0]);
  expect(found.ways).toStrictEqual(["manual false"]);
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

test("redis gets the app's prefix, and a silent or closed Redis fails in time", () => {
  expect.hasAssertions();
  const found = answers(
    ["create-once", "log", "open-redis", "timer"],
    `
    import { openRedis } from "#/lib/open-redis.ts";
    console.error = () => {};
    const seen: string[] = [];
    const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data(socket, data) {
      for (const command of data.toString().split(/(?=\\*\\d+\\r\\n)/u)) {
        const words = command.split("\\r\\n").filter((word) => word !== "" && !/^[*$]\\d+$/u.test(word));
        const name = words[0]?.toLowerCase() ?? "";
        if (name === "hello") socket.write("%1\\r\\n$5\\r\\nproto\\r\\n:3\\r\\n");
        else if (name === "info") socket.write("$19\\r\\nredis_version:7.0.0\\r\\n");
        else {
          if (name !== "client") seen.push(words.join(" "));
          if (name !== "get") socket.write("+OK\\r\\n");
        }
      }
    } } });
    const redis = openRedis({ name: "test", host: "127.0.0.1", port: server.port, timeoutMs: 300, keyPrefix: "app" });
    const failure = async (work: Promise<unknown>) => work.then(() => "none", (error) => error.message);
    const first = await redis.run(async (client) => client.set("a", "1"));
    const silent = await failure(redis.run(async (client) => client.get("b")));
    redis.close();
    const closed = await failure(redis.run(async (client) => client.set("late", "1")));
    const wrongPrefix = await failure(Promise.resolve().then(() => openRedis({ name: "test", host: "127.0.0.1", port: 1, timeoutMs: 300, keyPrefix: "app*" })));
    console.log("answer " + JSON.stringify({ first, silent, closed, seen, wrongPrefix }));`,
  );
  expect(found).toStrictEqual({
    first: "OK",
    silent: "Command timed out",
    closed: expect.stringMatching(/writeable|closed/u),
    seen: ["set app:a 1", "get app:b"],
    wrongPrefix: "A Redis key prefix has only A-Z a-z 0-9 . _ - :",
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

test("a token has 32 random bytes, and never none", () => {
  expect.hasAssertions();
  expect(randomToken()).toMatch(/^[\w-]{43}$/u);
  expect(randomToken()).not.toBe(randomToken());
  for (const bytes of [0, -1, 1.5, 1025]) {
    expect(() => randomToken(bytes)).toThrow(RangeError);
  }
});
