import { expect, test } from "vitest";

import { run } from "./run-shared.ts";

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
      weaker: [{ origin: "http://web.test", host: "web.test", "sec-fetch-site": "cross-site" }], weakerOld: [{ origin: "http://web.test", host: "web.test", "x-forwarded-proto": "https" }], weakerDirect: [{ origin: "http://web.test", host: "web.test" }, "POST", "/api/notes", "https://web.test"], strange: [{ origin: "ftp://web.test", host: "web.test" }], notInList: [{ ...other, "x-forwarded-host": "outer.test, web.test, inner.test:3000" }], notByHost: [{ origin: "https://10.0.0.1", host: "10.0.0.1", "x-forwarded-host": "web.test, inner.test" }], weakerInList: [{ origin: "http://web.test", host: "10.0.0.1", "x-forwarded-host": "web.test, inner.test", "x-forwarded-proto": "https, http" }], ...Object.fromEntries(["web.test@evil.test", "evil.test/x", "evil.test?a", "evil.test#a", "evil.test\\\\a"].map((name, at) => ["malformed" + at, [{ ...other, "x-forwarded-host": name + ", web.test" }]])), sameEnding: [{ origin: "https://evilweb.test", host: "web.test" }], partOfName: [{ origin: "https://web.test", host: "10.0.0.1", "x-forwarded-host": "a.web.test, web.test.evil.test" }], sameSiteInList: [{ origin: "https://a.test", host: "10.0.0.1", "x-forwarded-host": "a.test, web.test", "sec-fetch-site": "same-site" }],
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
    "sameEnding",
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

test("the shared client keeps an id in its place, never sends a change twice, and gives the page no reason of the server", async () => {
  expect.hasAssertions();
  const { result } = await run(`
    import { hc } from "hono/client";
    import { dehydrate, MutationObserver } from "@tanstack/react-query";
    import { createApiClient, read } from "#/lib/api-client.ts";
    import { openDoor } from "#/lib/api-door.ts";
    import { queryClientWith } from "#/lib/query-client.ts";
    const asked = [];
    const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: ({ method, url }) => {
      const { pathname } = new URL(url);
      asked.push(method + " " + pathname);
      const status = Number(pathname.split("/").at(-1));
      return status > 0 ? new Response(null, { status, headers: { location: "/api/notes" } }) : Response.json({});
    } });
    const note = createApiClient(hc, { address: server.url.origin }).api.notes[":id"];
    const outcome = async (ask) => read(ask()).then(() => "answer", ({ code }) => code);
    const ids = [];
    for (const id of ["a/b", "../admin", "..", ".", ""]) ids.push(await outcome(() => note.$get({ param: { id } })));
    const gets = asked.splice(0);
    const changes = [];
    for (const id of ["303", "307", "308"]) changes.push(await outcome(() => note.$post({ param: { id } })));
    const door = openDoor({ apiUrl: () => server.url.origin, allowed: ["/api/notes/*"], cookies: [] });
    const passed = await Promise.all(["303", "307", "308"].map(async (id) => (await door(new Request("http://web.test/api/notes/" + id, { method: "POST" }))).status));
    const sent = asked.splice(0);
    const cache = queryClientWith({ defaultOptions: { mutations: { retry: 9 } } });
    const failed = async () => { asked.push("save"); throw new Error("planted"); };
    await new MutationObserver(cache, { mutationFn: failed }).mutate().catch(() => {});
    void cache.prefetchQuery({ queryKey: ["a"], queryFn: async () => { throw new Error("planted"); } });
    const [{ promise }] = dehydrate(cache, { shouldDehydrateQuery: () => true }).queries;
    const shown = await promise.then(() => "data", ({ message }) => message);
    console.log("RESULT " + JSON.stringify({ ids, gets, changes, passed, sent, asked, shown }));
    process.exit(0);`);
  const posts = ["303", "307", "308"].map((id) => `POST /api/notes/${id}`);
  expect(result).toStrictEqual({
    ids: ["answer", "answer", "not_found", "not_found", "not_found"],
    gets: ["GET /api/notes/a%2Fb", "GET /api/notes/..%2Fadmin"],
    changes: ["upstream_error", "upstream_error", "upstream_error"],
    passed: [303, 502, 502],
    sent: [...posts, ...posts],
    asked: ["save"],
    shown: "redacted",
  });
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
