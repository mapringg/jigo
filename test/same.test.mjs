import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, linkSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { tree } from "./tree.mjs";

const SAME = join(import.meta.dirname, "../src/same.ts");
const E2E = "E2E_TELEMETRY_DISABLED=1 bunx --bun --no-install e2e run";

const project = () => ({
  "package.json": JSON.stringify({ scripts: { check: "jigo check" }, type: "module", name: "shop" }),
  ".claude/skills/verify-shop/scripts/app.mjs": "",
  "bunfig.toml": '[install]\nexact = true\n\n[test]\npreload = ["@mapringg/jigo/sealed"]\n',
  ".gitignore": "node_modules/\nspecial\n",
  ".claude/skills/verify-shop/SKILL.md": "# Verify\n",
  "apps/api/package.json": JSON.stringify({ name: "api", dependencies: { hono: "4.0.0" }, scripts: { dev: "bun dev.ts", start: "bun first.ts && bun src/server.ts" } }),
  "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { "@tanstack/react-router": "1.0.0" }, scripts: { dev: "vite", preview: "vite preview", "maps:sync": "bun maps.ts" } }),
  "apps/web/e2e.config.ts": "export default {};\n",
});

function run(cwd, name) {
  const code = `const same = await import(${JSON.stringify(SAME)}); console.log(JSON.stringify((await same.${name}()) ?? []));`;
  const { status, stdout, stderr } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

test("fix writes what is the same in every project, and leaves what a person must decide", (t) => {
  const cwd = tree(t, project());
  const before = run(cwd, "sameProblems");
  for (const file of ["package.json", "apps/api/package.json", "apps/web/package.json", "bunfig.toml", ".gitignore", "t3.json", ".vscode/settings.json", ".codex/skills/verify-shop"])
    assert.ok(before.some((problem) => problem.startsWith(`${file}: `)), file);

  run(cwd, "repairSame");
  assert.deepEqual(run(cwd, "sameProblems"), ['apps/web/package.json: Set the script dev to "bun --bun vite dev", as in every project. Other steps may stand beside it, joined with &&.']);

  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const root = JSON.parse(read("package.json"));
  assert.deepEqual(Object.keys(root), ["name", "private", "type", "scripts"]);
  assert.equal(root.scripts.app, "bun .claude/skills/verify-shop/scripts/app.mjs");
  assert.equal(root.scripts.test, "jigo test");
  assert.equal(root.scripts.e2e, "bun run --sequential --no-exit-on-error --workspaces --if-present e2e");
  assert.equal(JSON.parse(read("apps/web/package.json")).scripts["e2e:report"], `${E2E} --video on`);
  assert.match(read("bunfig.toml"), /^env = false\n\n\[install\]\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = \["@mapringg\/jigo"\]\nexact = true\n/);
  assert.match(read(".gitignore"), /^node_modules\n[^]*\nnode_modules\/\nspecial\n$/);
  assert.equal(readlinkSync(join(cwd, ".gemini/skills/verify-shop")), "../../.claude/skills/verify-shop");

  const repaired = read("package.json");
  run(cwd, "repairSame");
  assert.equal(read("package.json"), repaired);
});

test("fix writes the shared code into each app that has or imports it, and nowhere else", (t) => {
  const cwd = tree(t, {
    ...project(),
    "apps/api/src/lib/timer.ts": "export const sleep = 1;\n",
    "apps/web/src/a.ts": 'import { sleep } from "#/lib/timer.ts";\n',
    "apps/liff/package.json": JSON.stringify({ name: "liff", dependencies: { "@tanstack/react-router": "1.0.0" } }),
    "apps/liff/src/a.ts": "export const a = 1;\n",
  });
  const wrong = () => run(cwd, "sameProblems").filter((problem) => problem.includes("jigo writes this file"));
  assert.deepEqual(wrong().map((problem) => problem.split(":")[0]), ["apps/api/src/lib/timer.ts", "apps/web/src/lib/timer.ts"]);
  const repair = () => spawnSync("bun", ["-e", `const { repairSame } = await import(${JSON.stringify(SAME)}); await repairSame();`], { cwd, encoding: "utf8" }).stderr;
  assert.equal(repair(), "apps/api/src/lib/timer.ts: Replaced, because jigo writes this file. If it held your own code, get it back from Git and put it in another file.\n");
  assert.equal(repair(), "");
  assert.deepEqual(wrong(), []);
  const wanted = readFileSync(join(import.meta.dirname, "../src/shared/timer.ts"), "utf8");
  for (const app of ["api", "web"]) assert.equal(readFileSync(join(cwd, `apps/${app}/src/lib/timer.ts`), "utf8"), wanted);
  assert.throws(() => readFileSync(join(cwd, "apps/liff/src/lib/timer.ts")));
});

test("shared code brings the shared code that it imports", (t) => {
  const cwd = tree(t, { ...project(), "apps/api/src/a.ts": 'import { stopOnSignals } from "#/lib/stop.ts";\n' });
  run(cwd, "repairSame");
  for (const name of ["log", "stop", "timer"]) assert.ok(readFileSync(join(cwd, `apps/api/src/lib/${name}.ts`), "utf8"));
  assert.deepEqual(run(cwd, "sameProblems").filter((problem) => problem.includes("jigo writes this file")), []);
});

test("the shared request log names the route and the code, never the address, and skips /health", (t) => {
  const shared = join(import.meta.dirname, "../src/shared");
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(join(import.meta.dirname, "../dev/example-lib/error-codes.ts"), "utf8"),
    ...Object.fromEntries(["errors", "json-only", "log", "request-log"].map((name) => [`lib/${name}.ts`, readFileSync(join(shared, `${name}.ts`), "utf8")])),
    "run.ts": `
      import { Hono } from "hono";
      import { defineHandler } from "hono/handler";
      import { z } from "zod";
      import { ApiError, onError, onNotFound } from "#/lib/errors.ts";
      import { jsonOnly } from "#/lib/json-only.ts";
      import { accessLog, requestId } from "#/lib/request-log.ts";
      const app = new Hono().use(requestId).use(accessLog).use(jsonOnly)
        .use("/mcp/*", (c) => c.text("mcp"))
        .get("/health", (c) => c.text("ok"))
        .get("/people/:id", () => { throw new ApiError("not_found"); })
        .post("/people", defineHandler({ json: z.object({}) })((c) => c.text("made")))
        .onError(onError).notFound(onNotFound);
      await app.request("/health");
      await app.request("/people/ann@example.com");
      await app.request("/secret-address");
      await app.request("/mcp/secret-address");
      await app.request("/people", { method: "POST", body: "{}", headers: { "content-type": "application/json" } });
      await app.request("/people", { method: "POST", body: "a=1", headers: { "content-type": "text/plain" } });`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8" });
  const lines = stdout.split("\n").filter((line) => line.startsWith("{")).map((line) => JSON.parse(line));
  assert.deepEqual(lines.map(({ message, method, route, status, code }) => [message, method, route, status, code]), [
    ["request", "GET", "/people/:id", 404, "not_found"],
    ["request", "GET", "unknown", 404, "not_found"],
    ["request", "GET", "/mcp/*", 200, undefined],
    ["request", "POST", "/people", 200, undefined],
    ["request", "POST", "/people", 400, "invalid_request"],
  ], stderr);
  assert.ok(lines.every(({ requestId, durationMs }) => requestId && durationMs >= 0));
  assert.doesNotMatch(stdout, /ann@example|secret-address/u);
});

test("the shared checks open only the listed addresses, and refuse a change from another website", (t) => {
  const shared = join(import.meta.dirname, "../src/shared");
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(join(import.meta.dirname, "../dev/example-lib/error-codes.ts"), "utf8"),
    ...Object.fromEntries(["errors", "log", "other-sites", "public-path"].map((name) => [`lib/${name}.ts`, readFileSync(join(shared, `${name}.ts`), "utf8")])),
    "run.ts": `
      import { Hono } from "hono";
      import { refuseOtherSites } from "#/lib/other-sites.ts";
      import { onError } from "#/lib/errors.ts";
      import { needsSignIn } from "#/lib/public-path.ts";
      const routes = ["/api/sessions", "/api/auth/*"];
      const door = new Hono().use((c, next) => needsSignIn(c, routes) ? c.text("sign in", 401) : next());
      for (const path of ["/api/sessions", "/api/sessions/:id", "/api/auth", "/api/auth/in", "/api/authors"]) door.get(path, (c) => c.text("in"));
      const open = [];
      for (const path of ["/api/sessions", "/api/sessions/1", "/api/auth", "/api/auth/in", "/api/authors", "/api/unknown"]) open.push((await door.request(path)).status);
      const app = new Hono().use(refuseOtherSites(["https://own.example"])).post("/", (c) => c.text("made")).get("/", (c) => c.text("read")).onError(onError);
      const own = { origin: "https://own.example" }, other = { origin: "https://other.example" };
      const statuses = [];
      for (const headers of [own, other, {}, { "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "cross-site" }, { ...other, authorization: "Bearer key" }, { ...other, authorization: "Bearer " }, { ...other, authorization: "Basic key" }, { ...other, authorization: "Bearer key", cookie: "a=1" }, { ...own, authorization: "Bearer key", cookie: "a=1" }, { authorization: "Bearer key", cookie: "a=1" }, { "content-type": "application/x-www-form-urlencoded" }])
        statuses.push((await app.request("/", { method: "POST", headers })).status);
      const json = [];
      for (const headers of [own, other, {}, { "sec-fetch-site": "cross-site" }, { ...own, "sec-fetch-site": "cross-site" }, { ...other, "sec-fetch-site": "same-origin" }, { origin: "http://own.example", "sec-fetch-site": "cross-site" }, { origin: "http://own.example" }, { ...other, host: "own.example", "x-forwarded-host": "other.example, own.example" }])
        json.push((await app.request("/", { method: "POST", body: "{}", headers: { ...headers, "content-type": "application/json" } })).status);
      json.push((await app.request("/", { headers: { ...other, "sec-fetch-site": "cross-site" } })).status);
      console.log(JSON.stringify({ open, statuses, json }));`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8" });
  assert.equal(stdout.trim(), JSON.stringify({
    open: [200, 401, 200, 200, 401, 404],
    statuses: [200, 403, 200, 200, 403, 200, 403, 403, 403, 200, 200, 403],
    json: [200, 403, 200, 403, 200, 200, 403, 403, 403, 200],
  }), stderr);
});

test("the shared errors answer in one form, and log only what the server could not do", (t) => {
  const shared = join(import.meta.dirname, "../src/shared");
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(join(import.meta.dirname, "../dev/example-lib/error-codes.ts"), "utf8"),
    ...Object.fromEntries(["errors", "log"].map((name) => [`lib/${name}.ts`, readFileSync(join(shared, `${name}.ts`), "utf8")])),
    "run.ts": `
      import { Hono } from "hono";
      import { HTTPException } from "hono/http-exception";
      import { ApiError, onError, onNotFound } from "#/lib/errors.ts";
      const app = new Hono().use((c, next) => { c.set("requestId", "r1"); return next(); })
        .get("/details", () => { throw new ApiError("invalid_request", { message: "No.", details: { missing: ["a"] }, headers: { "retry-after": "5" } }); })
        .get("/outside", () => { throw new ApiError("unavailable", { cause: new Error("cable") }); })
        .get("/told", () => { throw new ApiError("unavailable"); })
        .get("/unknown", () => { throw new Error("private words"); })
        .get("/teapot", () => { throw new HTTPException(418); })
        .onError(onError).notFound(onNotFound);
      const answers = [];
      for (const path of ["details", "outside", "told", "unknown", "teapot", "none"]) {
        const answer = await app.request("/" + path);
        answers.push([answer.status, answer.headers.get("retry-after"), await answer.json()]);
      }
      console.log("ANSWERS" + JSON.stringify(answers));`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8" });
  const error = (code, message, more = {}) => ({ error: { code, message, ...more, requestId: "r1" } });
  const answers = stdout.split("ANSWERS")[1];
  assert.ok(answers, stderr);
  assert.deepEqual(JSON.parse(answers), [
    [400, "5", error("invalid_request", "No.", { details: { missing: ["a"] } })],
    [503, null, error("unavailable", "The service is unavailable.")],
    [503, null, error("unavailable", "The service is unavailable.")],
    [500, null, error("internal", "Something went wrong.")],
    [400, null, error("invalid_request", "The request is invalid.")],
    [404, null, error("not_found", "The resource was not found.")],
  ]);
  const lines = `${stdout}${stderr}`.split("\n").filter((line) => line.includes("request failed"));
  assert.deepEqual(lines.map((line) => JSON.parse(line).code), ["unavailable", "internal"]);
  assert.match(lines[0], /cable/u);
});

test("the shared JSON helpers check what they read, and answer broken text without throwing", (t) => {
  const code = `
    const { parseJson, safeParseJson, stringifyJson } = await import(${JSON.stringify(join(import.meta.dirname, "../src/shared/json.ts"))});
    const check = (value) => { if (typeof value !== "number") throw new Error("no number"); return value; };
    const schema = { parse: check, safeParse: (value) => typeof value === "number" ? { success: true, data: value } : { success: false, error: "no number" } };
    const thrown = (run) => { try { run(); return false; } catch { return true; } };
    console.log(JSON.stringify([parseJson(schema, "1"), thrown(() => parseJson(schema, "{")), thrown(() => parseJson(schema, "[]")), safeParseJson(schema, "2").data, safeParseJson(schema, "{").success, safeParseJson(schema, "[]").success, stringifyJson({ a: 1 })]));`;
  const { stdout } = spawnSync("bun", ["-e", code], { cwd: tree(t, {}), encoding: "utf8" });
  assert.deepEqual(JSON.parse(stdout), [1, true, true, 2, false, false, '{"a":1}']);
});

test("the shared server start answers a failure without its text, waits for a slow answer and closes a silent connection", (t) => {
  const lib = join(import.meta.dirname, "../src/shared");
  const cwd = tree(t, {
    "package.json": JSON.stringify({ type: "module", imports: { "#/lib/*": "./lib/*" } }),
    ...Object.fromEntries(["log", "serve"].map((name) => [`lib/${name}.ts`, readFileSync(join(lib, `${name}.ts`), "utf8").replace("_SECONDS = 255", "_SECONDS = 1")])),
    "a.ts": `
      import { serve } from "#/lib/serve.ts";
      const fetchPage = async ({ url }) => {
        if (url.endsWith("/slow")) await Bun.sleep(6500);
        if (url.endsWith("/bad")) throw new RangeError("0812345678");
        return new Response("ok");
      };
      const server = serve({ fetch: fetchPage, hostname: "127.0.0.1", port: 0 });
      const read = async (path) => { const answer = await fetch(new URL(path, server.url)); return [answer.status, await answer.text()]; };
      const isClosed = async (path) => {
        const { promise, resolve } = Promise.withResolvers();
        await Bun.connect({ hostname: "127.0.0.1", port: server.port, socket: { open: (socket) => void socket.write("GET " + path + " HTTP/1.1\\r\\nHost: a\\r\\n\\r\\n"), data: () => {}, close: () => resolve(true) } });
        return Promise.race([promise, Bun.sleep(9000).then(() => false)]);
      };
      console.log(JSON.stringify([await read("/"), await read("/bad"), ...(await Promise.all([read("/slow"), Promise.all(["/", "/bad"].map(isClosed))]))]));
      await server.stop();`,
  });
  const { status, stdout, stderr } = spawnSync("bun", ["a.ts"], { cwd, encoding: "utf8" });
  assert.equal(status, 0);
  assert.doesNotMatch(stdout + stderr, /0812345678/);
  const [good, bad, slow, closed] = JSON.parse(stdout.trim().split("\n").at(-1));
  assert.deepEqual(good, [200, "ok"]);
  assert.deepEqual([slow, closed], [[200, "ok"], [true, true]]);
  assert.equal(bad[0], 500);
  assert.equal(JSON.parse(bad[1]).error.code, "internal");
});

test("the shared logger hides what may quote customer data, and never throws", (t) => {
  const code = `
    const { extendLog, log } = await import(${JSON.stringify(join(import.meta.dirname, "../src/shared/log.ts"))});
    const secret = "0812345678";
    const named = (name, more) => Object.assign(new Error("Quotes " + secret, more), { name });
    const say = (error) => log.info("said", { error });
    say(new Error("At https://user:key@host.co/O'Neil/x?phone=" + secret, { cause: Object.assign(new Error("Failed query: " + secret), { params: [secret], errno: "23505" }) }));
    for (const name of ["AI_JSONParseError", "MongoNetworkError", "ReplyError", "SyntaxError"]) say(new Error("Outer", { cause: named(name) }));
    say({ params: [secret] });
    say(secret);
    say(Object.assign(new Error("ok"), { code: "Quotes " + secret }));
    say(Object.assign(new Error("ok"), { stack: null }));
    say({ toString: 1 });
    say(Object.assign(new Error("ok"), { code: { toString: () => "OK", secret } }));
    say(named("RangeError"));
    say(Object.assign(named("AI_APICallError"), { statusCode: 429, isRetryable: true }));
    log.info("image", { url: "https://host.co/a b?phone=" + secret, toJSON: () => undefined });
    say(Object.assign(named("LineRefusedError"), { message: "LINE said 400", isSafeToLog: true }));
    const loop = {}; loop.loop = loop; log.info("loop", { loop });
    const failed = Object.assign(new Error("Failed query: " + secret), { params: [secret], toJSON: () => secret });
    log.info("nested", { context: { errors: [failed] } });
    log.info("spaced", { error: new Error("Failed for https://host.co/a b?key=" + secret + "&more=" + secret) });
    for (const tail of ["b#access_token=", "?api+key=", "b?a=1 2&key="]) say(new Error("Outer", { cause: new Error("At HTTPS://host.co/a " + tail + secret) }));
    const shortened = Object.assign(new Error("Failed query: " + secret), { params: [secret] });
    void shortened.stack;
    shortened.message = "Failed query";
    say(new Error("Outer", { cause: shortened }));
    say(Object.assign(new Error("ok"), { name: undefined }));
    log.info("changed", { context: { toJSON: () => failed } });
    extendLog({ fields: () => ({ toJSON: () => undefined, traceId: "t" }) });
    log.info("traced");
    extendLog({ listen: () => { throw new Error("no"); }, fields: () => { throw new Error("no"); } });
    log.info("last");`;
  const { status, stdout, stderr } = spawnSync("bun", ["-e", code], { cwd: tree(t, {}), encoding: "utf8" });
  assert.equal(status, 0);
  assert.doesNotMatch(stdout + stderr, /0812345678|key|Neil/);
  const lines = stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.length, 26);
  assert.deepEqual([lines[24].message, lines[24].traceId], ["traced", "t"]);
  assert.equal(lines[0].error.message, "At https://host.co");
  assert.equal(lines[0].error.cause.errno, "23505");
  assert.equal(lines[1].error.cause.type, "AI_JSONParseError");
  assert.equal(lines[14].error.message, "LINE said 400");
  assert.equal(lines[15].unreadable, true);
  assert.equal(lines[16].context.errors[0].type, "Error");
  assert.equal(lines[17].error.message, "Failed for https://host.co b");
  assert.match(lines[21].error.cause.stack, /^at /);
  assert.equal(lines[22].error.type, "Error");
  assert.deepEqual([lines[23].message, lines[23].context.type], ["changed", "Error"]);
  assert.deepEqual([lines[12].error.statusCode, lines[12].error.isRetryable, lines[13].url], [429, true, "https://host.co"]);
});

test("a script has a standard name or an area, and an app has no .gitignore and no second way to import", (t) => {
  const files = project();
  const web = JSON.parse(files["apps/web/package.json"]);
  const cwd = tree(t, {
    ...files,
    "apps/web/.gitignore": "dist\n",
    "apps/web/package.json": JSON.stringify({ ...web, imports: { "#/*.ts": "./src/*.ts" }, scripts: { ...web.scripts, icons: "bun icons.ts" } }),
  });
  run(cwd, "repairSame");
  const problems = run(cwd, "sameProblems").join("\n");
  assert.match(problems, /^apps\/web\/package\.json: Name the script icons <area>:<verb>/m);
  assert.match(problems, /^apps\/web\/package\.json: Write "#\/\*": "\.\/src\/\*" in imports/m);
  assert.match(problems, /^apps\/web\/\.gitignore: Move what is special/m);
  assert.doesNotMatch(problems, /maps:sync/);
});

test("a stale install is named", (t) => {
  const cwd = tree(t, { ...project(), "bun.lock": '"@mapringg/jigo": ["@mapringg/jigo@4.6.0", ""]' });
  const home = tree(t, { "package.json": '{ "version": "4.5.0" }' });
  cpSync(join(import.meta.dirname, "../src"), join(home, "src"), { recursive: true });
  const code = `console.log((await (await import(${JSON.stringify(join(home, "src/same.ts"))})).sameProblems())[0]);`;
  const { stdout } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  assert.equal(stdout.trim(), "bun.lock: Run bun install. jigo 4.5.0 is installed, and this project uses 4.6.0.");
});

const same = (cwd, file) => run(cwd, "sameProblems").filter((problem) => problem.startsWith(`${file}: `));

test("fix keeps the settings that a project wrote, and Bun can still read them", (t) => {
  for (const [before, after, left] of [
    ["env = true\n[install]\nexact = false\n", 'env = true\n[install]\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\nexact = false\n', 2],
    ["smol = true\n", 'env = false\n\nsmol = true\n\n[install]\nexact = true\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\n', 0],
    ["  [ install ]\nexact = true\n", 'env = false\n\n[ install ]\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\nexact = true\n', 0],
    ["install.exact = true\n", "install.exact = true\n", 3],
    ["[test]\nenv = false\n", 'env = false\n\n[test]\nenv = false\n\n[install]\nexact = true\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\n', 0],
  ]) {
    const cwd = tree(t, { ...project(), "bunfig.toml": before });
    run(cwd, "repairSame");
    assert.equal(readFileSync(join(cwd, "bunfig.toml"), "utf8"), after);
    assert.equal(same(cwd, "bunfig.toml").length, left);
  }
});

test("fix keeps custom scripts, files and ignore rules, and names them", (t) => {
  const own = '{ "scripts": [] }';
  const files = project();
  const root = JSON.parse(files["package.json"]);
  const cwd = tree(t, {
    ...files,
    "package.json": JSON.stringify({ ...root, scripts: { test: "bun generate.ts && jigo test" } }),
    "t3.json": own,
    ".gitignore": "*.example\n.env*\n!audit.log\n!dev-*\n*.pem\n",
  });
  run(cwd, "repairSame");
  assert.equal(JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")).scripts.test, "bun generate.ts && jigo test");
  assert.equal(readFileSync(join(cwd, "t3.json"), "utf8"), own);
  assert.match(same(cwd, "package.json").join(), /Set the script test to "jigo test"/);
  assert.match(same(cwd, "t3.json").join(), /Make this the same/);
  spawnSync("git", ["init", "-q"], { cwd });
  const { stdout } = spawnSync("git", ["check-ignore", "audit.log", ".env.example", ".env", "a.log", "dev-key.pem"], { cwd, encoding: "utf8" });
  assert.deepEqual(stdout.trim().split("\n"), [".env", "a.log", "dev-key.pem"]);
});

test("fix writes nothing through a link", (t) => {
  const outside = tree(t, { "t3.json": "{}" });
  const cwd = tree(t, project());
  symlinkSync(join(outside, "t3.json"), join(cwd, "t3.json"));
  const before = readFileSync(join(cwd, "package.json"), "utf8");
  run(cwd, "repairSame");
  assert.equal(readFileSync(join(outside, "t3.json"), "utf8"), "{}");
  assert.equal(readFileSync(join(cwd, "package.json"), "utf8"), before);
  assert.match(same(cwd, "t3.json").join(), /Replace this link/);

  const other = tree(t, project());
  symlinkSync(outside, join(other, ".codex"));
  run(other, "repairSame");
  assert.deepEqual(readdirSync(outside), ["t3.json"]);
  assert.match(same(other, ".codex").join(), /Replace this link/);
});

test("fix stops at linked apps and packages folders, before anything is written or formatted", (t) => {
  for (const name of ["apps", "packages"]) {
    const files = { ...project(), "packages/shared/package.json": '{ "name": "@repo/shared" }', "scripts/a.mjs": "const  a=1" };
    const cwd = tree(t, files);
    const outside = tree(t, {});
    renameSync(join(cwd, name), join(outside, name));
    symlinkSync(join(outside, name), join(cwd, name));
    spawnSync("git", ["init", "-q"], { cwd });
    const { status, stderr } = spawnSync("bun", [join(import.meta.dirname, "../src/cli.ts"), "fix"], { cwd, encoding: "utf8" });
    assert.equal(status, 1);
    assert.match(stderr, new RegExp(`^${name}: Replace this link`));
    for (const [file, text] of Object.entries(files)) assert.equal(readFileSync(join(cwd, file), "utf8"), text, file);
  }
});

test("fix leaves an [install] inside a text alone, and the check sees a rule that hides .env.example", (t) => {
  const text = 'note = """\n[install]\n"""\n';
  const cwd = tree(t, { ...project(), "bunfig.toml": text, ".gitignore": ".env*\n.env.*\n" });
  spawnSync("git", ["init", "-q"], { cwd });
  run(cwd, "repairSame");
  assert.equal(readFileSync(join(cwd, "bunfig.toml"), "utf8"), text);
  assert.match(same(cwd, ".gitignore").join(), /after every rule that hides \.env\.example/);
});

test("the launcher must exist, and links must lead to the skill of their name", (t) => {
  const cwd = tree(t, { ...project(), ".claude/skills/other/SKILL.md": "# Other\n", ".codex/skills/other/SKILL.md": "# Copy\n" });
  symlinkSync("nowhere", join(cwd, ".codex/skills/verify-shop"));
  mkdirSync(join(cwd, ".gemini/skills"), { recursive: true });
  symlinkSync("../../.claude/skills/other", join(cwd, ".gemini/skills/verify-shop"));
  for (const link of [".codex/skills/verify-shop", ".gemini/skills/verify-shop", ".codex/skills/other"]) assert.equal(same(cwd, link).length, 1, link);
  run(cwd, "repairSame");
  assert.equal(readlinkSync(join(cwd, ".codex/skills/verify-shop")), "../../.claude/skills/verify-shop");
  assert.equal(readlinkSync(join(cwd, ".gemini/skills/verify-shop")), "../../.claude/skills/other");
  assert.match(same(cwd, ".gemini/skills/verify-shop").join(), /Delete this link/);
  assert.equal(lstatSync(join(cwd, ".codex/skills/other")).isDirectory(), true);
  assert.match(same(cwd, ".codex/skills/other").join(), /Delete this copy/);
  assert.equal(same(cwd, "package.json").length, 0);
  rmSync(join(cwd, ".claude/skills/verify-shop/scripts"), { recursive: true });
  assert.match(same(cwd, "package.json").join(), /Add \.claude\/skills\/verify-shop\/scripts\/app\.mjs/);
});

test("fix writes a new file in place of a hard link, and stops at a linked app", (t) => {
  const outside = tree(t, project());
  const names = ["package.json", "bunfig.toml", ".gitignore", "apps/api/package.json"];
  const cwd = tree(t, project());
  for (const name of names) {
    rmSync(join(cwd, name));
    linkSync(join(outside, name), join(cwd, name));
  }
  run(cwd, "repairSame");
  for (const name of names) {
    assert.equal(readFileSync(join(outside, name), "utf8"), project()[name], name);
    assert.notEqual(readFileSync(join(cwd, name), "utf8"), project()[name], name);
  }

  const other = tree(t, project());
  symlinkSync(join(outside, "apps/web"), join(other, "apps/site"));
  assert.match(run(other, "repairSame").join(), /^apps\/site: Replace this link/);
  assert.equal(readFileSync(join(other, "package.json"), "utf8"), project()["package.json"]);
});

test("the check asks Git whether .env stays out and .env.example stays in", (t) => {
  for (const [text, problem] of [
    [" .env*\n!.env.example\n", undefined],
    [".env*\n!.env.example\n*.example\n", /hides \.env\.example/],
    [".env*\n!.env.example\n!.env.local\n", /Ignore \.env\.local/],
    [".env*\n!.env.example\n!apps/web/.env\n", /Ignore apps\/web\/\.env\./],
    [".env*\n!.env.example\napps/web/*.example\n", /hides apps\/web\/\.env\.example/],
  ]) {
    const cwd = tree(t, { ...project(), ".gitignore": text, "apps/เว็บ/package.json": "{}" });
    spawnSync("git", ["init", "-q"], { cwd });
    run(cwd, "repairSame");
    const { stdout } = spawnSync("git", ["check-ignore", ".env"], { cwd, encoding: "utf8" });
    assert.equal(stdout.trim(), ".env");
    const found = same(cwd, ".gitignore").join();
    if (problem === undefined) assert.equal(found, "");
    else assert.match(found, problem);
  }
});

test("the shared settings reader treats empty text as not set, and names every wrong setting without its value", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/server-env.ts": readFileSync(join(import.meta.dirname, "../src/shared/server-env.ts"), "utf8"),
    "run.ts": `
      import { z } from "zod";
      import { readEnv, serverEnv } from "#/lib/server-env.ts";
      console.log(JSON.stringify(readEnv(z.object({ ...serverEnv, KEY: z.string().min(8).refine((key) => !key.includes("bad"), { error: ({ input }) => "not " + input }), PLACE: z.string().refine((place) => new URL(place)).optional() }))));`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const read = (env) => spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } });
  const { stdout, stderr } = read({ PORT: "", HOST: " ", KEY: " long-enough " });
  assert.deepEqual(JSON.parse(stdout || "{}"), { NODE_ENV: "production", HOST: "", PORT: 4000, SHUTDOWN_TIMEOUT_MS: 20_000, KEY: " long-enough " }, stderr);
  const wrong = read({ PORT: "99999", KEY: "secret" });
  assert.equal(wrong.status, 1);
  assert.match(wrong.stderr, /These settings are missing or wrong: PORT \(too_big\), KEY \(too_small\)/u);
  assert.doesNotMatch(wrong.stderr, /99999|"secret"/u);
  const told = read({ KEY: "bad-secret-key" }).stderr;
  assert.match(told, /missing or wrong: KEY \(custom\)$/mu);
  const thrown = read({ KEY: "long-enough", PLACE: "secret place" }).stderr;
  assert.match(thrown, /A check of the settings failed/u);
  assert.doesNotMatch(told + thrown, /bad-secret-key|secret place/u);
});

test("the shared settings file is read by a server that asks for it, but never in a test", (t) => {
  const cwd = tree(t, {
    ".env": "FROM_FILE=yes\nGIVEN=file\n",
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(join(import.meta.dirname, "../src/shared/settings-file.ts"), "utf8"),
    "run.ts": 'import { loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); console.log(process.env.FROM_FILE, process.env.GIVEN);',
  });
  const read = (NODE_ENV) => spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, GIVEN: "shell", NODE_ENV } }).stdout.trim();
  assert.equal(read("production"), "yes shell");
  assert.equal(read("test"), "undefined shell");
});

test("the shared test starts each test at one time, and puts back the time, the settings and the log after its clean-ups", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "env.ts": 'export const env: { LIMIT: string; EXTRA?: string; RELAY?: string } = { LIMIT: "file" };\n',
    "lib/test.fixture.ts": readFileSync(join(import.meta.dirname, "../src/shared/test.fixture.ts"), "utf8"),
    "lib/app.fixture.ts": `
      import { onTestFinished } from "vitest";
      import { env } from "#/env.ts";
      import { stubEnv, test as base } from "#/lib/test.fixture.ts";
      export const cleaned: unknown[] = [];
      export const test = base.extend<{ relay: null; store: null }>({
        relay: [async ({ stubEnvForFile }, provide) => {
          stubEnvForFile({ RELAY: "file relay" });
          await provide(null);
          console.info("relay closes with", env.RELAY);
        }, { auto: true, scope: "file" }],
        store: [async ({ clock: _set }, provide) => {
          onTestFinished(() => void cleaned.push([env.LIMIT, env.EXTRA, new Date().getUTCFullYear()]));
          stubEnv({ EXTRA: "store" });
          await provide(null);
        }, { auto: true }],
      });
    `,
    "a.test.ts": `
      import { expect, vi } from "vitest";
      import { env } from "#/env.ts";
      import { cleaned, test } from "#/lib/app.fixture.ts";
      import { clock as outside, stubEnv as stubOutside } from "#/lib/test.fixture.ts";
      const kept: { lines?: string[] } = {};
      expect(() => outside(0)).toThrow("Call clock while a test");
      expect(() => stubOutside({ LIMIT: "x" })).toThrow("Call stubEnv while a test");
      test("changes everything", ({ clock, stubEnv, recordErrors, recordLog }) => {
        expect(new Date().toISOString()).toBe("2026-01-01T00:00:00.000Z");
        const [errors, log] = [recordErrors(), recordLog()];
        clock("2030-05-01T00:00:00Z");
        stubEnv({ LIMIT: "test" });
        console.error("bad %s", "a", 1);
        console.log("good");
        expect([errors, log, new Date().getUTCFullYear(), env]).toEqual([["bad a 1"], ["good"], 2030, { LIMIT: "test", EXTRA: "store", RELAY: "file relay" }]);
        expect(() => clock("no date")).toThrow();
        clock("2030-05-01T00:00:00Z");
        kept.lines = errors;
      });
      test("starts again", () => {
        console.error("later");
        expect(cleaned).toEqual([["test", "store", 2030]]);
        expect(env).toEqual({ LIMIT: "file", EXTRA: "store", RELAY: "file relay" });
        expect([kept.lines, new Date().getUTCFullYear()]).toEqual([["bad a 1"], 2026]);
      });
      test("names a clock that stands still", ({ clock }) => {
        vi.useRealTimers();
        vi.useFakeTimers({ toFake: ["setTimeout"] });
        expect(() => clock("2030-05-01T00:00:00Z")).toThrow("did not go to");
      });
      const other = test.extend<{ now: Date }>({ now: new Date("2027-02-03T00:00:00Z") });
      other("starts at its own time", () => {
        expect(new Date().toISOString()).toBe("2027-02-03T00:00:00.000Z");
      });
    `,
    "b.test.ts": `
      import { expect, test } from "vitest";
      import { env } from "#/env.ts";
      test("the next file has the real time and the old settings", () => {
        expect([env.LIMIT, env.EXTRA ?? env.RELAY, new Date().getUTCFullYear() === 2027]).toEqual(["file", undefined, false]);
        expect(performance.timeOrigin + performance.now() - Date.now()).toBeLessThan(60_000);
      });
    `,
  });
  const { status, stdout, stderr } = spawnSync("bun", ["test", "./a.test.ts", "./b.test.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  assert.equal(status, 0, stderr);
  assert.match(stderr, /5 pass\n 0 fail/u);
  assert.match(stdout + stderr, /relay closes with file relay/u);
});

test("a setting changed by a test and by its file comes back right in the next test and the next file", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "env.ts": 'export const env: { LIMIT: string; RELAY?: string; TOKEN?: string } = { LIMIT: "real", TOKEN: "real" };\n',
    "lib/test.fixture.ts": readFileSync(join(import.meta.dirname, "../src/shared/test.fixture.ts"), "utf8"),
    "a.test.ts": `
      import { expect } from "vitest";
      import { env } from "#/env.ts";
      import { test as base } from "#/lib/test.fixture.ts";
      const test = base.extend<{ store: null; relay: null; late: null }>({
        store: [async ({ stubEnv }, provide) => {
          stubEnv({ LIMIT: "store" });
          await provide(null);
        }, { auto: true }],
        relay: [async ({ stubEnvForFile }, provide) => {
          stubEnvForFile({ RELAY: "relay", LIMIT: "relay" });
          await provide(null);
          console.info("relay closes with", env.RELAY, env.LIMIT);
        }, { auto: true, scope: "file" }],
        late: [async ({ stubEnvForFile }, provide) => {
          stubEnvForFile({ TOKEN: "late" });
          await provide(null);
        }, { scope: "file" }],
      });
      test("changes what the file changed", ({ stubEnv }) => {
        stubEnv({ RELAY: "test", TOKEN: undefined });
        expect(env).toEqual({ LIMIT: "store", RELAY: "test" });
        expect("TOKEN" in env).toBe(false);
      });
      test("has the file's settings again", ({ stubEnv, late }) => {
        expect(env).toEqual({ LIMIT: "store", RELAY: "relay", TOKEN: "late" });
        stubEnv({ TOKEN: "test" });
        expect([env.TOKEN, late]).toEqual(["test", null]);
      });
    `,
    "b.test.ts": `
      import { expect, test } from "vitest";
      import { env } from "#/env.ts";
      test("the next file has the real settings", () => expect(env).toStrictEqual({ LIMIT: "real", TOKEN: "real" }));
    `,
  });
  const { status, stdout, stderr } = spawnSync("bun", ["test", "./a.test.ts", "./b.test.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  assert.equal(status, 0, stderr);
  assert.match(stdout + stderr, /relay closes with relay relay/u);
});

test("a fixture that waits in its clean-up can take the real timers back", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "env.ts": "export const env = {};\n",
    "lib/test.fixture.ts": readFileSync(join(import.meta.dirname, "../src/shared/test.fixture.ts"), "utf8"),
    "a.test.ts": `
      import { expect, vi } from "vitest";
      import { test as base } from "#/lib/test.fixture.ts";
      const test = base.extend<{ store: null }>({
        store: [async ({ clock: _set }, provide) => {
          await provide(null);
          vi.useRealTimers();
          await new Promise((resolve) => setTimeout(resolve, 5));
          console.info("closed");
        }, { auto: true }],
      });
      test("holds the timers", () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
        expect(new Date().getUTCFullYear()).toBe(2026);
      }, 1000);
      test("starts at the fixed time again", () => expect(new Date().toISOString()).toBe("2026-01-01T00:00:00.000Z"));
    `,
  });
  const { status, stdout, stderr } = spawnSync("bun", ["test", "./a.test.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  assert.equal(status, 0, stderr);
  assert.match(stdout + stderr, /closed\n[^]*closed\n/u);
});

test("stubEnv takes undefined only for a setting that may be absent", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "type": "module" }',
    "tsconfig.json": JSON.stringify({ extends: join(import.meta.dirname, "../tsconfig.json"), compilerOptions: { types: ["node", "bun-types", "bun-types/vitest"], paths: { "#/*": ["./*"] } }, include: ["."] }),
    "env.ts": 'export const env: { LIMIT: string; TOKEN?: string } = { LIMIT: "1" };\n',
    "lib/test.fixture.ts": readFileSync(join(import.meta.dirname, "../src/shared/test.fixture.ts"), "utf8"),
    "a.ts": 'import { stubEnv } from "#/lib/test.fixture.ts";\nstubEnv({ TOKEN: undefined, LIMIT: "2" });\nstubEnv({ TOKEN: "a" });\nstubEnv({ LIMIT: undefined });\nstubEnv({ OTHER: "a" });\n',
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout } = spawnSync(join(cwd, "node_modules/.bin/tsc"), ["--noEmit", "--pretty", "false", "-p", "."], { cwd, encoding: "utf8" });
  assert.deepEqual(stdout.match(/^\S+\(\d+/gmu), ["a.ts(4", "a.ts(5"], stdout);
});

const CN_USER = 'import { cn } from "#/lib/cn.ts";\n';

function cnOf(cwd, folder, ...classes) {
  const code = `const { cn } = await import(${JSON.stringify(join(cwd, folder, "src/lib/cn.ts"))}); console.log(${JSON.stringify(classes)}.map((each) => cn(each)).join("|"));`;
  const { stdout, stderr } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  assert.equal(stderr, "");
  return stdout.trim().split("|");
}

function withTheme(t, files) {
  const cwd = tree(t, { ...project(), "apps/web/src/a.tsx": CN_USER, ...files });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  run(cwd, "repairSame");
  return cwd;
}

test("fix writes one cn that knows the names in the theme, and names a stale one", (t) => {
  const css = "apps/web/src/globals.css";
  const file = "apps/web/src/lib/cn.ts";
  const theme = (text) =>
    `:root { --text-not-a-size: 1px; }\n@theme inline {\n  --text-caption: 13px;\n  --text-caption--line-height: 18px;\n  --color-other: var(--text-caption);\n  @keyframes a { 50% { opacity: 0; } }\n  --radius-low: 4px;\n  --inset-shadow-frame: 0 0;\n${text}}\n@utility truncate {\n  overflow: hidden;\n}\n`;
  const cwd = withTheme(t, { [css]: theme("") });
  assert.throws(() => readFileSync(join(cwd, "apps/api/src/lib/cn.ts")));
  assert.doesNotMatch(readFileSync(join(cwd, file), "utf8"), /not-a-size|truncate|line-height/);
  assert.deepEqual(cnOf(cwd, "apps/web", "text-caption text-red-500", "rounded-low rounded-md", "inset-shadow-frame inset-shadow-red-500"), ["text-caption text-red-500", "rounded-md", "inset-shadow-frame inset-shadow-red-500"]);
  assert.deepEqual(same(cwd, file), []);

  const names = Array.from({ length: 12 }, (_, index) => `  --text-size-${index}: 1px;\n`);
  writeFileSync(join(cwd, css), theme(names.join("")));
  assert.match(same(cwd, file).join(), /Run bun run fix/);
  run(cwd, "repairSame");
  assert.deepEqual(same(cwd, file), []);
  assert.match(readFileSync(join(cwd, file), "utf8"), /"size-11",/);
  assert.equal(spawnSync("bun", ["fmt", "--no-config", "--sort-imports", "--check", file], { cwd }).status, 0);
});

test("a style name that the theme takes back is a size no more", (t) => {
  const css = "apps/web/src/globals.css";
  const file = "apps/web/src/lib/cn.ts";
  const sizes = "@theme {\n  --text-brand: 13px;\n  --text-old: 12px;\n  --text-shadow-soft: 0 0;\n}\n";
  const cwd = withTheme(t, { [css]: sizes });
  assert.deepEqual(cnOf(cwd, "apps/web", "text-brand text-red-500"), ["text-brand text-red-500"]);
  writeFileSync(join(cwd, css), `${sizes}@theme {\n  --text-brand: initial;\n  --color-brand: red;\n}\n`);
  assert.match(same(cwd, file).join(), /Run bun run fix/);
  run(cwd, "repairSame");
  assert.deepEqual(cnOf(cwd, "apps/web", "text-brand text-red-500", "text-old text-red-500"), ["text-red-500", "text-old text-red-500"]);
  writeFileSync(join(cwd, css), `${sizes}@theme {\n  --text-*: initial;\n  --text-new: 1px;\n}\n`);
  run(cwd, "repairSame");
  assert.deepEqual(cnOf(cwd, "apps/web", "text-old text-red-500", "text-new text-red-500", "text-shadow-soft text-shadow-red-500"), ["text-red-500", "text-new text-red-500", "text-shadow-soft text-shadow-red-500"]);
});

test("each cn knows the names of its own app, of packages, and no other", (t) => {
  const STORE = "node_modules/.bun/moves/node_modules";
  const size = (name) => `@theme {\n  --text-${name}: 1px;\n}\n`;
  const app = (name) => JSON.stringify({ name, dependencies: { "@tanstack/react-router": "1.0.0" } });
  const cwd = tree(t, {
    ...project(),
    "apps/web/src/a.tsx": `${CN_USER}import { Card } from "@repo/ui/card";\n`,
    "apps/web/src/globals.css": `@import "tailwindcss";\n@import "@repo/ui/theme.css";\n@import "moves";\n${size("web")}`,
    "apps/mobile/package.json": app("mobile"),
    "apps/mobile/src/a.tsx": `${CN_USER}import { use } from "@repo/ui/use-press";\n`,
    "apps/mobile/src/globals.css": `@import "@repo/ui/theme.css";\n${size("mobile")}`,
    "packages/ui/package.json": '{ "name": "@repo/ui", "exports": { "./theme.css": "./src/theme.css", "./card": "./src/components/card.tsx", "./use-press": "./src/hooks/use-press.ts" } }',
    "packages/ui/src/theme.css": size("shared"),
    "packages/ui/src/components/card.tsx": CN_USER,
    "packages/ui/src/hooks/use-press.ts": "",
    [`${STORE}/moves/package.json`]: '{ "name": "moves", "exports": { ".": { "style": "./dist/a.css", "default": "./a.js" } } }',
    [`${STORE}/moves/a.js`]: "",
    [`${STORE}/moves/dist/a.css`]: `@import "deep";\n/* --text-no: 1px; } */ ${size("moves")}`,
    [`${STORE}/deep/package.json`]: '{ "name": "deep", "style": "./deep.css" }',
    [`${STORE}/deep/deep.css`]: size("deep"),
  });
  mkdirSync(join(cwd, "node_modules/@repo"));
  symlinkSync(join(cwd, STORE, "moves"), join(cwd, "node_modules/moves"));
  symlinkSync("../../packages/ui", join(cwd, "node_modules/@repo/ui"));
  run(cwd, "repairSame");
  const knows = (folder) => /text: \[(.*)\]/.exec(readFileSync(join(cwd, folder, "src/lib/cn.ts"), "utf8"))[1];
  assert.equal(knows("apps/web"), '"shared", "deep", "moves", "web"');
  assert.equal(knows("apps/mobile"), '"shared", "mobile"');
  assert.equal(knows("packages/ui"), '"shared", "deep", "moves", "web"');
});

test("own utilities that set the same properties replace each other, and others stay", (t) => {
  const utility = (name, ...lines) => `@utility ${name} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;
  const cwd = withTheme(t, {
    "apps/web/src/globals.css": [
      utility("text-frame", "width: 1px;", "white-space: nowrap;"),
      utility("text-box", "white-space: nowrap;", "width: 2px;"),
      utility("drop-shadow-a", "filter: drop-shadow(0 0);"),
      utility("drop-shadow-b", "filter: drop-shadow(1px 0);"),
      utility("text-glow", "&:hover { width: 1px; white-space: nowrap; }"),
    ].join(""),
  });
  assert.deepEqual(cnOf(cwd, "apps/web", "text-frame text-box", "drop-shadow-a drop-shadow-b", "text-frame text-glow text-red-500"), ["text-box", "drop-shadow-b", "text-frame text-glow text-red-500"]);
});

test("own utilities with a value replace each other, and a name never clashes with a built-in group", (t) => {
  const cwd = withTheme(t, {
    "apps/web/src/globals.css": [
      "@utility pb-safe-* {\n  padding-bottom: calc(--spacing(--value(integer)) + 1px);\n}\n",
      "@utility pb-safe-6 {\n  padding-bottom: 6px;\n}\n",
      "@utility -tilt-* {\n  --tilt: calc(--value(integer) * -1deg);\n}\n@utility tilt-* {\n  --tilt: calc(--value(integer) * 1deg);\n}\n",
      "@utility slide {\n  --slide: 1px;\n}\n@utility drop {\n  --slide: 2px;\n}\n",
      "@utility slide-* {\n  --slide: --value(integer);\n  --more: 1;\n}\n@utility drop-* {\n  --slide: --value(integer);\n  --more: 2;\n}\n",
      "@utility gap {\n  --own: 1px;\n}\n@utility 2xl {\n  --own: 2px;\n}\n",
    ].join(""),
  });
  assert.deepEqual(cnOf(cwd, "apps/web", "pb-safe-4 pb-safe-8", "pb-safe-4 pb-safe-6", "pb-safe-6 pb-safe-4", "tilt-1 -tilt-2", "gap-2 gap", "gap 2xl", "gap-2 gap-4", "slide drop", "slide-1 drop-1"), [
    "pb-safe-8",
    "pb-safe-6",
    "pb-safe-4",
    "-tilt-2",
    "gap-2 gap",
    "2xl",
    "gap-4",
    "drop",
    "drop-1",
  ]);
  assert.equal(spawnSync("bun", ["fmt", "--no-config", "--sort-imports", "--check", "apps/web/src/lib/cn.ts"], { cwd }).status, 0);
});

test("the names are the ones that Tailwind reads", (t) => {
  const cwd = withTheme(t, {
    "apps/web/src/globals.css": '@import url(./sizes.css);\n@import "./more";\n@theme {\n  --text-*: initial;\n  --color-base: red;\n  --color-lg: blue;\n  --text-1_5: 6px;\n}\n',
    "apps/web/src/sizes.css": "@theme {\n  --leading-low: 1;\n}\n@utility dots {\n  background: url(data:image/png;base64,AA==);\n}\n",
    "apps/web/src/more.css": "@theme {\n  --radius-low: 1px;\n}\n@utility lines {\n  background: none;\n}\n",
  });
  assert.deepEqual(cnOf(cwd, "apps/web", "text-1.5 text-base", "text-1_5 text-base", "text-lg text-base", "leading-low leading-3", "rounded-low rounded-md", "dots lines"), ["text-1.5 text-base", "text-1_5 text-base", "text-base", "leading-3", "rounded-md", "lines"]);
});

test("fix writes cn only for screens, and nothing else into packages/ui", (t) => {
  const own = 'export const cn = "zh-CN";\n';
  const errors = "export class UiError extends Error {}\n";
  const cwd = withTheme(t, {
    "apps/api/src/lib/cn.ts": own,
    "apps/api/src/a.ts": CN_USER,
    "apps/web/src/a.tsx": CN_USER.replaceAll('"', "'"),
    "packages/ui/package.json": '{ "name": "@repo/ui" }',
    "packages/ui/src/a.tsx": `${CN_USER}import { UiError } from "#/lib/errors.ts";\n`,
    "packages/ui/src/lib/errors.ts": errors,
  });
  const read = (file) => readFileSync(join(cwd, file), "utf8");
  assert.equal(read("apps/api/src/lib/cn.ts"), own);
  assert.equal(read("packages/ui/src/lib/errors.ts"), errors);
  for (const folder of ["apps/web", "packages/ui"]) assert.deepEqual(cnOf(cwd, folder, "p-1 p-2"), ["p-2"]);
  assert.deepEqual(same(cwd, "/lib/"), []);
});

test("an image is no color, and @theme counts inside a layer and in a package's one style", (t) => {
  const cwd = withTheme(t, {
    "apps/web/src/globals.css": '@import "looks";\n@layer theme {\n  @theme {\n    --text-caption: 12px;\n    --background-image-hero: url("/hero.jpg");\n    --background-image-both: none;\n    --color-both: red;\n  }\n}\n',
    "apps/web/node_modules/looks/package.json": '{ "name": "looks", "exports": { "style": "./theme.css", "default": "./index.js" } }',
    "apps/web/node_modules/looks/theme.css": "@theme {\n  --text-label: 1px;\n}\n",
    "apps/web/node_modules/looks/index.js": "",
  });
  assert.deepEqual(cnOf(cwd, "apps/web", "bg-hero bg-red-500", "bg-hero bg-none", "bg-both bg-red-500", "text-caption text-red-500", "text-label text-red-500"), [
    "bg-hero bg-red-500",
    "bg-none",
    "bg-red-500",
    "text-caption text-red-500",
    "text-label text-red-500",
  ]);
});

test("a utility with a value does not take in another one whose name starts the same", (t) => {
  const cwd = withTheme(t, {
    "apps/web/src/globals.css": "@utility flag-* {\n  width: --value(integer);\n}\n@utility flag-auto {\n  height: auto;\n}\n",
  });
  assert.deepEqual(cnOf(cwd, "apps/web", "flag-2 flag-auto", "flag-auto flag-2 flag-3"), ["flag-2 flag-auto", "flag-auto flag-3"]);
});

test("a server can forget the proxies that its shell or its settings file names", (t) => {
  const cwd = tree(t, {
    ".env": "HTTPS_PROXY=http://proxy.example\nKEPT=yes\n",
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(join(import.meta.dirname, "../src/shared/settings-file.ts"), "utf8"),
    "run.ts":
      'import { forgetProxies, loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); forgetProxies(); console.log(process.env.KEPT, Object.keys(process.env).filter((name) => /proxy/iu.test(name)).length);',
  });
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, http_proxy: "http://proxy.example", ALL_PROXY: "http://proxy.example" };
  assert.equal(spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env }).stdout.trim(), "yes 0");
});

test("an API's scripts start the server in one of the exact ways, and a starter of its own is free", (t) => {
  const problems = (scripts) => same(tree(t, { ...project(), "apps/api/package.json": JSON.stringify({ name: "api", private: true, dependencies: { hono: "4.0.0" }, scripts: { start: "bun src/server.ts", ...scripts } }) }), "apps/api/package.json");
  const server = "NODE_ENV=development bun --watch src/server.ts";
  for (const dev of [
    server,
    "bun ../../scripts/stores.mjs && NODE_ENV=development SHUTDOWN_TIMEOUT_MS=1 bun --watch --no-clear-screen src/server.ts",
    `bun scripts/tool.ts export all && DEBUG=1 bun scripts/seed.ts && ${server}`,
    `bun scripts/a.ts  &&  ${server}`,
    `DB_PORT=1 bun scripts/db.ts --PORT=2 && ${server}`,
    `bun lint src/server.ts && ${server}`,
    "bun src/lib/dev.ts",
    "bun run start:guarded",
    `bun start.ts && ${server}`,
    "NODE_ENV=development bun src/lib/dev.ts",
    "export TZ=UTC && bun src/lib/dev.ts",
  ]) assert.deepEqual(problems({ dev }), [], dev);
  for (const dev of [
    "bun --watch src/server.ts",
    "bun has-port.ts || export PORT=${PORT:-4100}; bun --watch src/server.ts",
    "NODE_ENV=development PORT=4100 bun --watch src/server.ts",
    "NODE_ENV=development SHUTDOWN_TIMEOUT_MS=${SHUTDOWN_TIMEOUT_MS:-1} bun --watch src/server.ts",
    `export PORT=4100 && ${server}`,
    "bun run start",
    "bun lint src/server.ts; bun src/server.ts",
    "bun fmt src/server.ts || bun src/server.ts",
    "bun scripts/a.ts && bun start",
  ]) assert.match(problems({ dev }).join(), /Start the server in the script dev with "NODE_ENV=development bun --watch src\/server\.ts"/, dev);
  for (const dev of ["PORT=4100 bun --watch src/server", "PORT=4100 bun run start", "cd src && HOST=a PORT=4100 bun --watch server.ts", `PORT=4100; export PORT && ${server}`, "PORT=4100 bun src/lib/dev.ts"])
    assert.match(problems({ dev }).join(), /Take HOST= and PORT= out of the script dev/, dev);
  const dev = "bun src/lib/dev.ts";
  assert.match(problems({ dev, start: "true; export PORT=4100 && bun src/server.ts" }).join(), /Take HOST= and PORT= out of the script start/);
  assert.deepEqual(problems({ dev, start: "bun scripts/a.ts  &&  bun src/server.ts" }), []);
  assert.deepEqual(problems({ dev, start: "bun scripts/tool.ts export all && MODE=a bun first.ts && bun src/server.ts" }), []);
  assert.match(problems({ dev, start: "export NODE_ENV=${NODE_ENV:-development} && bun src/server.ts" }).join(), /Export nothing in the script start/);
});

test("two APIs in one project have two usual ports", (t) => {
  const wrong = (email, api = "", more = {}) => {
    const cwd = tree(t, {
      ...project(),
      "apps/api/src/env.ts": `export const env = readEnv(z.object({ ...serverEnv, ${api} }));\n`,
      "apps/email/package.json": JSON.stringify({ name: "email", dependencies: { hono: "4.0.0" } }),
      "apps/email/src/env.ts": `export const env = readEnv(z.object({ ...serverEnv, ${email} }));\n`,
      ...more,
    });
    return run(cwd, "sameProblems").filter((problem) => problem.includes("cannot run together"));
  };
  const port = (value) => `PORT: serverEnv.PORT.prefault(${value})`;
  for (const other of ["4100", "EMAIL_PORT", "4000 + 100", "4000 as const", "0"]) assert.deepEqual(wrong(port(other)), [], other);
  assert.deepEqual(wrong(port("0"), port("0")), []);
  for (const equal of ["4_000", '"4000"', "'04000'", "\n  4000,\n", "4000 // usual\n", "4000 /* usual */"]) assert.equal(wrong(port(equal)).length, 1, equal);
  assert.match(wrong("").join(), /^apps\/email\/src\/env\.ts: apps\/api\/src\/env\.ts has the port 4000 too.*prefault\(4100\)\.$/);
  assert.match(wrong(port("4100"), port("4100")).join(), /has the port 4100 too.*prefault\(4000\)\.$/);
  const many = tree(t, { ...project(), ...Object.fromEntries(["zeta", "mail", "beta", "api"].map((name) => [`apps/${name}/package.json`, JSON.stringify({ name, dependencies: { hono: "4.0.0" } })])) });
  const sorted = run(many, "sameProblems").filter((problem) => problem.includes("cannot run together")).map((problem) => problem.split(" ").slice(0, 2).join(" "));
  assert.deepEqual(sorted, ["beta", "mail", "zeta"].map((name) => `apps/${name}/src/env.ts: apps/api/src/env.ts`));
  const three = wrong("", "", { "apps/jobs/package.json": JSON.stringify({ name: "jobs", dependencies: { hono: "4.0.0" } }), "apps/jobs/src/env.ts": "" });
  assert.deepEqual(three.map((problem) => problem.match(/prefault\((\d+)\)/)[1]), ["4100", "4200"]);
});

test("a missing settings file is fine, and one that cannot be read stops the start", (t) => {
  const start = (files) => {
    const cwd = tree(t, {
      "bunfig.toml": "env = false\n",
      "settings-file.ts": readFileSync(join(import.meta.dirname, "../src/shared/settings-file.ts"), "utf8"),
      "run.ts": 'import { loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); console.log("started");',
      ...files,
    });
    return spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } });
  };
  assert.equal(start({}).stdout.trim(), "started");
  const broken = start({ ".env/a-folder": "" });
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /EISDIR/u);
});

const MONGO = `
  import { createServer } from "node:net";
  import { BSON, MongoClient } from "mongodb";
  const quiet = new Set(["hello", "ismaster", "endSessions"]);
  const rows = [{ _id: "a", name: "ann" }, { _id: 7, name: 5 }, { _id: 8, name: 6 }];
  export const commands = [];
  export const walked = [];
  const waiting = { rows: [] };
  const reply = (command) => {
    const [kind] = Object.keys(command);
    if (!quiet.has(kind)) commands.push(command);
    if (command[kind] === "refused") return { ok: 0, code: 86, errmsg: "no" };
    if (command[kind] === "pages") {
      const all = [...Array.from({ length: 5 }, (_, at) => ({ _id: at, name: "a" + at, order: at === 2 || at === 3 ? "bad" : at })), ...(command.filter.long ? Array.from({ length: 200 }, (_, at) => ({ _id: at + 5, name: "b", order: "bad" })) : [])];
      const from = all.filter(({ _id }) => _id > (command.filter.after ?? -1) && _id < (command.filter.before ?? 999));
      const sent = from.slice(command.skip ?? 0).slice(0, command.limit);
      return { ok: 1, cursor: { id: BSON.Long.ZERO, ns: "a.b", firstBatch: sent } };
    }
    if (command[kind] === "walked") {
      const from = walked.filter(({ _id }) => _id > (command.filter.after ?? -1));
      waiting.rows = from.slice(command.skip ?? 0).slice(0, command.limit || undefined);
      const firstBatch = waiting.rows.splice(0, command.batchSize ?? 101);
      return { ok: 1, cursor: { id: BSON.Long.fromNumber(waiting.rows.length === 0 || command.singleBatch ? 0 : 5), ns: "a.walked", firstBatch } };
    }
    if (kind === "getMore") {
      const nextBatch = waiting.rows.splice(0, command.batchSize ?? 101);
      return { ok: 1, cursor: { id: BSON.Long.fromNumber(waiting.rows.length === 0 ? 0 : 5), ns: "a.walked", nextBatch } };
    }
    if (kind === "findAndModify") return { ok: 1, value: command.query._id === "none" ? null : rows[0], lastErrorObject: { n: 1 } };
    return { ok: 1, isWritablePrimary: true, maxWireVersion: 21, minWireVersion: 0, maxBsonObjectSize: 2 ** 24, maxMessageSizeBytes: 48_000_000, maxWriteBatchSize: 100_000, cursor: { id: BSON.Long.ZERO, ns: "a.b", firstBatch: command.limit === 1 ? rows.slice(1, 2) : rows } };
  };
  const server = createServer((socket) => {
    let waiting = Buffer.alloc(0);
    socket.on("error", () => {});
    socket.on("data", (bytes) => {
      waiting = Buffer.concat([waiting, bytes]);
      while (waiting.length >= 16 && waiting.length >= waiting.readInt32LE(0)) {
        const request = waiting.subarray(0, waiting.readInt32LE(0));
        waiting = waiting.subarray(request.length);
        const isMessage = request.readInt32LE(12) === 2013;
        const body = BSON.serialize(reply(isMessage ? BSON.deserialize(request.subarray(21)) : { hello: 1 }));
        const head = Buffer.alloc(isMessage ? 21 : 36);
        head.writeInt32LE(head.length + body.length, 0);
        head.writeInt32LE(request.readInt32LE(4), 8);
        head.writeInt32LE(isMessage ? 2013 : 1, 12);
        if (!isMessage) head.writeInt32LE(1, 32);
        socket.write(Buffer.concat([head, body]));
      }
    });
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  export const { port } = server.address();
  export const client = new MongoClient("mongodb://127.0.0.1:" + port);
  export const stop = () => new Promise((done) => server.close(done));
  export const start = () => new Promise((done) => server.listen(port, "127.0.0.1", done));`;

test("the shared collection sends each index unchanged through the real driver, and checks what it reads", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(["collection", "log", "stored-record-error"].map((name) => [`lib/${name}.ts`, readFileSync(join(import.meta.dirname, `../src/shared/${name}.ts`), "utf8")])),
    "mongo.ts": MONGO,
    "lib/database.ts": `
      import { client } from "#/mongo.ts";
      export const QUERY_LIMIT = { maxTimeMS: 7 };
      export const appDatabase = () => client.db("app");`,
    "run.ts": `
      import { z } from "zod";
      import { buildAllIndexes, defineCollection, nullIfBroken } from "#/lib/collection.ts";
      import { StoredRecordError } from "#/lib/stored-record-error.ts";
      import { client, commands } from "#/mongo.ts";
      const sent = () => commands.splice(0).map(({ lsid, $clusterTime, ...command }) => command);
      const schema = z.object({ _id: z.string(), name: z.string() });
      const unique = { key: { name: 1, _id: -1 }, name: "own_name", unique: true, partialFilterExpression: { name: { $type: "string" } } };
      const people = defineCollection("people", schema, { indexes: [unique, { key: { at: 1 }, background: false }] });
      const queueName = { now: "unset" };
      const queue = defineCollection(() => queueName.now, schema, { indexes: [{ key: { at: 1 }, expireAfterSeconds: 0 }, { key: { name: 1 } }], indexesOnDemand: true });
      const perStore = (database) => defineCollection("people", schema, { indexes: [{ key: { at: 1 } }], indexesOnDemand: true, database });
      defineCollection(() => { throw new Error("no name"); }, schema, { indexes: [{ key: { a: 1 } }] });
      defineCollection("refused", schema, { indexes: [{ key: { a: 1 } }] });
      const plain = defineCollection("plain", schema, { indexes: [] });
      queueName.now = "chosen";
      const before = sent();
      await buildAllIndexes();
      const all = sent();
      await queue.buildIndexes({ maxTimeMS: 5 });
      const limited = sent();
      await perStore(() => client.db("other")).buildIndexes();
      const handedIn = sent();
      await plain.buildIndexes();
      await plain.buildIndexes({ maxTimeMS: 5 });
      const empty = sent();
      const read = await people.only(schema.pick({ name: true })).findReadable({ a: 1 }, { limit: 3 });
      const [asked] = sent();
      const names = people.only(schema.pick({ name: true }));
      const otherFields = { projection: { secret: 1 } };
      await Promise.allSettled([names.findOne({}, otherFields), names.findEvery({}, otherFields), names.findReadable({}, otherFields), names.findPage({}, { ...otherFields, limit: 1, cursor: schema }), names.findOneAndUpdate({}, { $set: { name: "" } }, otherFields), names.findOneAndDelete({}, otherFields)]);
      const kept = sent().map(({ projection, fields }) => projection ?? fields);
      await people.only(schema.pick({ name: true }), { name: { $slice: 1 } }).findReadable({});
      const [{ projection: named }] = sent();
      const error = await people.findOne({}).catch(({ name, message, id, fields }) => ({ name, message, id, fields }));
      const metadata = { includeResultMetadata: true };
      const changed = [await people.findOneAndUpdate({}, { $set: { name: "ann" } }, metadata), await people.findOneAndDelete({}, metadata), await people.findOneAndDelete({ _id: "none" }, metadata)];
      const { id: noId, fields: noFields } = new StoredRecordError("old form");
      const pages = defineCollection("pages", z.object({ name: z.string() }), { indexes: [] });
      const cursor = z.object({ _id: z.number(), order: z.number() }).transform(({ _id }) => [_id, "x"]);
      const page = async (limit, filter) => { const { records, next } = await pages.findPage(filter, { limit, cursor }); return [records.map(({ name }) => name).slice(0, 5).join(" "), next ?? null]; };
      const paged = [await page(2, {}), await page(3, {}), await page(3, { long: 1 }), await page(2, { after: 1 }), await page(5, {}), await page(1, { after: 4, long: 1 }), await page(6, { long: 1 }), await page(3, { before: 4 }), await page(1, { after: 1, before: 4 })];
      const broken = await nullIfBroken(people.findOne({}));
      const other = await nullIfBroken(Promise.reject(new Error("offline"))).catch(({ message }) => message);
      console.log("RESULT" + JSON.stringify({ before, all, limited, handedIn, empty, read, asked, kept, named, error, changed, old: [noId ?? null, noFields], paged, broken, other }));
      process.exit(0);`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", timeout: 20_000 });
  const result = JSON.parse(/^RESULT(.*)$/mu.exec(stdout)?.[1] ?? "{}");
  const byName = (commands = []) => commands.toSorted((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);
  const make = (createIndexes, $db, indexes, options) => ({ createIndexes, indexes, ...options, $db });
  const unique = { key: { name: 1, _id: -1 }, name: "own_name", unique: true, partialFilterExpression: { name: { $type: "string" } } };
  assert.deepEqual({ ...result, all: byName(result.all), limited: byName(result.limited) }, {
    before: [],
    all: byName([
      make("people", "app", [{ ...unique, background: true }, { key: { at: 1 }, name: "at_1", background: false }]),
      make("refused", "app", [{ key: { a: 1 }, name: "a_1", background: true }]),
    ]),
    limited: byName([
      make("chosen", "app", [{ key: { at: 1 }, name: "at_1", expireAfterSeconds: 0 }], { maxTimeMS: 5 }),
      make("chosen", "app", [{ key: { name: 1 }, name: "name_1" }], { maxTimeMS: 5 }),
    ]),
    handedIn: [make("people", "other", [{ key: { at: 1 }, name: "at_1" }])],
    empty: [],
    read: [{ name: "ann" }],
    asked: { find: "people", filter: { a: 1 }, projection: { name: 1 }, limit: 3, maxTimeMS: 7, $db: "app" },
    kept: Array.from({ length: 7 }, () => ({ name: 1 })),
    named: { name: { $slice: 1 } },
    error: { name: "StoredRecordError", message: "A stored record in people has a wrong field", id: 7, fields: ["_id", "name"] },
    changed: [{ _id: "a", name: "ann" }, { _id: "a", name: "ann" }, null],
    old: [null, []],
    paged: [["a0 a1", [1, "x"]], ["a0 a1 a4", null], ["a0 a1 a4", null], ["a4", null], ["a0 a1 a4", null], ["", null], ["a0 a1 a4", null], ["a0 a1", null], ["", null]],
    broken: null,
    other: "offline",
  }, stderr);
  assert.equal((stdout + stderr).split("MongoDB index build failed").length, 3);
  assert.doesNotMatch(stdout + stderr, /"name":[56]/u);
  const told = (stdout + stderr).split("\n").filter((line) => line.includes("stored record has a wrong field"));
  assert.equal(told.length, 16);
  assert.match(told[0], /"collection":"people","id":"7","fields":"name","count":2/u);
});

test("walking through the pages of a list gives each good record once and in order, and ends", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(["collection", "log", "stored-record-error"].map((name) => [`lib/${name}.ts`, readFileSync(join(import.meta.dirname, `../src/shared/${name}.ts`), "utf8")])),
    "mongo.ts": MONGO,
    "lib/database.ts": `
      import { client } from "#/mongo.ts";
      export const QUERY_LIMIT = {};
      export const appDatabase = () => client.db("app");`,
    "run.ts": `
      import { z } from "zod";
      import { defineCollection } from "#/lib/collection.ts";
      import { walked } from "#/mongo.ts";
      const seed = { now: 7 };
      const upTo = (most) => { seed.now = (seed.now * 48_271) % 2_147_483_647; return seed.now % (most + 1); };
      const list = defineCollection("walked", z.object({ _id: z.number(), name: z.string() }), { indexes: [] });
      const cursor = z.object({ _id: z.number(), order: z.number() }).transform(({ _id }) => _id);
      const poor = [{ name: "old" }, { name: "broken", order: "bad" }, { name: 5, order: "bad" }];
      const rich = [{ name: "good", order: 1 }, { name: "good", order: 1 }, { name: 5, order: 1 }];
      const wrong = [];
      const seen = { longer: 0, shorter: 0 };
      for (let round = 0; round < 300; round += 1) {
        const limit = [1, 2, 3, 25, 150][round % 5];
        const run = () => Array.from({ length: [0, upTo(3), 95 + upTo(10), upTo(limit + 300)][upTo(3)] }, () => poor[upTo(2)]);
        const good = () => Array.from({ length: 1 + upTo(4) }, () => rich[upTo(2)]);
        const tail = Array.from({ length: [0, upTo(5), 100 + upTo(300)][upTo(2)] }, () => poor[upTo(2)]);
        walked.splice(0, walked.length, ...[...Array.from({ length: 1 + upTo(5) }, () => [...run(), ...good()]).flat(), ...tail].map((record, _id) => ({ _id, ...record })));
        const ids = [];
        const place = { after: -1, pages: 0 };
        while (place.after !== undefined && place.pages <= walked.length) {
          const options = { limit, cursor, skip: 2 };
          const { records, next } = await list.findPage({ after: place.after }, options);
          ids.push(...records.map(({ _id }) => _id));
          if (records.length > limit) seen.longer += 1;
          if (records.length < limit && next !== undefined) seen.shorter += 1;
          place.after = next;
          place.pages += 1;
        }
        const isGood = (id) => typeof walked[id].order === "number";
        const expected = walked.filter(({ _id, name }) => typeof name === "string" && isGood(_id)).map(({ _id }) => _id);
        const inOrder = ids.every((id, at) => at === 0 || id > ids[at - 1]);
        if (!inOrder || place.after !== undefined || String(ids) !== String(expected)) wrong.push({ round, limit, ids: ids.length, pages: place.pages });
      }
      console.log("RESULT" + JSON.stringify({ wrong, longer: seen.longer, shorter: seen.shorter > 0 }));
      process.exit(0);`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", timeout: 20_000, maxBuffer: 2 ** 26 });
  assert.deepEqual(JSON.parse(/^RESULT(.*)$/mu.exec(stdout)?.[1] ?? "{}"), { wrong: [], longer: 0, shorter: true }, stderr.slice(-2000));
});

test("the shared collection refuses a wrong page size, reads on after a small batch, and accepts a strict shape", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(["collection", "log", "stored-record-error"].map((name) => [`lib/${name}.ts`, readFileSync(join(import.meta.dirname, `../src/shared/${name}.ts`), "utf8")])),
    "mongo.ts": MONGO,
    "lib/database.ts": `
      import { client } from "#/mongo.ts";
      export const QUERY_LIMIT = {};
      export const appDatabase = () => client.db("app");`,
    "run.ts": `
      import { z } from "zod";
      import { defineCollection } from "#/lib/collection.ts";
      import { commands, walked } from "#/mongo.ts";
      walked.push(...Array.from({ length: 9 }, (_, _id) => ({ _id, name: _id === 8 ? 5 : "a" + _id })));
      const list = defineCollection("walked", z.object({ _id: z.number(), name: z.string() }), { indexes: [] });
      const cursor = z.object({ _id: z.number() }).transform(({ _id }) => _id);
      const failed = ({ name, message, id, fields }) => ({ name, message, id, fields });
      const refused = [];
      for (const limit of [-1, 0, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "2", undefined]) refused.push(await list.findPage({}, { limit, cursor }).then(({ records }) => records.length, ({ name }) => name));
      const sent = commands.length;
      const batches = [];
      for (const batch of [{ batchSize: 2 }, { batchSize: 2, singleBatch: true }, { batchSize: 1, singleBatch: true }, { batchSize: -2 }]) {
        const { records, next } = await list.findPage({}, { limit: 4, cursor, ...batch });
        batches.push([records.map(({ name }) => name).join(" "), next ?? null]);
      }
      const evenLater = z.object({ _id: z.literal([1, 7]) }).transform(({ _id }) => _id);
      const later = [];
      for (const batch of [{ batchSize: 2, singleBatch: true }, { batchSize: -2 }]) {
        const { records, next } = await list.findPage({}, { limit: 1, cursor: evenLater, ...batch });
        later.push([records.map(({ name }) => name).join(" "), next ?? null]);
      }
      const names = list.only(z.strictObject({ name: z.string() }));
      const strict = { one: await names.findOne({ after: 1 }).catch(failed), many: (await names.findReadable({})).length, page: (await names.findPage({}, { limit: 2, cursor })) };
      const extra = await list.only(z.strictObject({ order: z.number().optional() })).findOne({}).catch(failed);
      const bad = await names.findOne({ after: 7 }).catch(failed);
      const loose = await list.only(z.looseObject({})).findOne({ after: 1 });
      const own = await list.only(z.strictObject({ _id: z.number(), name: z.string() })).findOne({ after: 1 });
      walked.splice(0, walked.length, ...[1, null, undefined, "4", 5].map((order, _id) => ({ _id, name: "a", order })));
      const byOrder = z.object({ _id: z.number(), order: z.number() });
      const orders = async (limit, after) => { const { records, next } = await list.only(byOrder.partial({ order: true }).extend({ order: z.unknown() })).findPage({ after }, { limit, cursor: byOrder }); return [records.map(({ order }) => order).join(" "), next?.order ?? null]; };
      const mixed = [await orders(1, -1), await orders(1, 0), await orders(2, -1)];
      const { log } = await import("#/lib/log.ts");
      const lines = [];
      log.warn = (text, { id, count }) => lines.push([id, count]);
      walked.splice(0, walked.length, ...[null, 1, "2", 3, 4].map((order, _id) => ({ _id, name: "a", order })));
      mixed.push(await orders(2, -1));
      await list.only(z.strictObject({ size: z.number() })).findOne({ after: 2 }).catch(() => {});
      const first = lines.splice(0);
      const people = defineCollection("people", z.object({ _id: z.string(), name: z.string() }), { indexes: [] });
      const rows = await people.aggregate(z.strictObject({ name: z.string() }), []);
      const grouped = { rows, lines: lines.splice(0) };
      walked.splice(0, walked.length, ...Array.from({ length: 102 }, (_, _id) => ({ _id, name: "a", order: _id === 101 ? 101 : null })));
      mixed.push(await orders(1, -1));
      lines.splice(0);
      walked.splice(0, walked.length, ...Array.from({ length: 250 }, (_, _id) => ({ _id, name: 5 })));
      const { records, next } = await list.findPage({}, { limit: 120, cursor: z.object({ order: z.number() }), singleBatch: true });
      const logged = { records: records.length, next: next ?? null, first, lines };
      console.log("RESULT" + JSON.stringify({ refused, sent, batches, later, mixed, logged, grouped, strict, extra, bad, loose, own }));
      process.exit(0);`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", timeout: 20_000 });
  const record = { name: "StoredRecordError", message: "A stored record in walked has a wrong field" };
  assert.deepEqual(JSON.parse(/^RESULT(.*)$/mu.exec(stdout)?.[1] ?? "{}"), {
    refused: Array.from({ length: 8 }, () => "RangeError"),
    sent: 0,
    batches: Array.from({ length: 4 }, () => ["a0 a1 a2 a3", 3]),
    later: Array.from({ length: 2 }, () => ["a1", 1]),
    mixed: [["1", 1], ["5", null], ["1 5", null], ["1 3", 3], ["101", null]],
    logged: { records: 0, next: null, first: [["0", 2], ["3", 1]], lines: [["0", 250]] },
    grouped: { rows: [{ name: "ann" }], lines: [["7", 2]] },
    strict: { one: { name: "a2" }, many: 8, page: { records: [{ name: "a0" }, { name: "a1" }], next: 1 } },
    extra: { ...record, id: 0, fields: [""] },
    bad: { ...record, id: 8, fields: ["name"] },
    loose: { _id: 2, name: "a2" },
    own: { _id: 2, name: "a2" },
  }, stderr);
});

test("a database opens at the start, works again after a failed first connection, and closes", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/mongo.ts": readFileSync(join(import.meta.dirname, "../src/shared/mongo.ts"), "utf8"),
    "mongo.ts": MONGO,
    "run.ts": `
      import { defineDatabase } from "#/lib/mongo.ts";
      import { commands, port, start, stop } from "#/mongo.ts";
      const asked = [];
      const limits = { connectTimeoutMS: 300, serverSelectionTimeoutMS: 301, socketTimeoutMS: 302, waitQueueTimeoutMS: 303 };
      const mongo = defineDatabase({ url: () => { asked.push("url"); return "mongodb://127.0.0.1:" + port; }, name: () => "chosen", ...limits, appName: "made-up" });
      const read = async (database) => database().collection("people").findOne({}).then(() => "ok", ({ name }) => name);
      const early = (() => { try { return mongo.database(); } catch ({ message }) { return message; } })();
      const sockets = [];
      const place = { url: "" };
      const checked = defineDatabase({ url: () => place.url, ...limits });
      const optional = defineDatabase({ url: () => place.url, optional: true, ...limits });
      const told = (error) => /hidden|word/u.test([error.message, error.stack, String(error), Bun.inspect(error), error.cause].join()) ? "tells the password" : error.message;
      const tryOptional = async (url) => {
        place.url = url;
        const { database, close } = optional.open();
        const kind = (() => { try { database(); return "made"; } catch (error) { return told(error); } })();
        await close();
        return kind;
      };
      const tryOpen = async (url) => {
        place.url = url;
        try {
          const { close } = checked.open();
          checked.client().on("topologyOpening", () => sockets.push(url));
          await Bun.sleep(20);
          await close();
          return "opened";
        } catch (error) {
          const isShut = (() => { try { checked.client(); return false; } catch ({ message }) { return message.startsWith("The database is not open"); } })();
          return [told(error), isShut];
        }
      };
      const addresses = [];
      const optionals = [];
      const wrong = ["", "nonsense", "mongodb://127.0.0.1:9/?wrongOption=1", "mongodb://ann:hidden-word@@h/db", "mongodb://ann:hidden-word", "mongodb://ann:hidden-word@h:x/db", "mongodb://ann:hidden-word/x@h/db", "mongodb://ann:hidden%zzword@h/db", "mongodb://ann:hidden-word@h/?wrongOption=hidden-word", "mongodb://ann:hidden-word@h/?hidden-word=1", "mongodb://ann:hidden-word@h/?maxPoolSize=hidden-word", "mongodb://ann:hidden-word@h/?authMechanism=hidden-word", "hidden-word"];
      for (const url of [...wrong, "mongodb://127.0.0.1:9"]) {
        addresses.push(await tryOpen(url));
        optionals.push(await tryOptional(url));
      }
      const names = [];
      const called = { name: "" };
      for (const isOptional of [false, true]) {
        const named = defineDatabase({ url: () => "mongodb://ann:hidden-word@127.0.0.1:9", name: () => called.name, optional: isOptional, ...limits });
        for (const name of ["made.up", "made-up"]) {
          called.name = name;
          const step = (() => { try { return { ...named.open(), at: "query" }; } catch (error) { return { at: "open", said: told(error) }; } })();
          const said = step.said ?? (() => { try { return step.database().databaseName; } catch (error) { return told(error); } })();
          names.push([step.at, said]);
          await step.close?.();
        }
      }
      const inAddress = (() => { try { return defineDatabase({ url: () => "mongodb://ann:hidden-word@127.0.0.1:9/made.up", ...limits }).open(); } catch (error) { return told(error); } })();
      const { database, close } = mongo.open();
      const atOpen = asked.length;
      await stop();
      const down = (await Promise.all([read(database), read(mongo.database)])).includes("ok");
      await start();
      const up = [await read(database), await read(mongo.database)];
      const kept = mongo.client();
      mongo.open();
      const same = mongo.client() === kept;
      const { connectTimeoutMS, serverSelectionTimeoutMS, socketTimeoutMS, waitQueueTimeoutMS, appName } = kept.options;
      const used = commands[0].$db;
      const ended = [];
      kept.once("topologyClosed", () => ended.push("ended"));
      await close();
      const late = (() => { try { return database(); } catch ({ message }) { return message; } })();
      mongo.open();
      const again = await read(database);
      const old = mongo.client();
      const closeOld = old.close.bind(old);
      old.close = async () => { await Bun.sleep(100); await closeOld(); ended.push("waited"); };
      const ending = close();
      mongo.open();
      const newer = mongo.client();
      await read(database);
      await ending;
      const renewed = mongo.client() === newer && ended.at(-1) === "waited";
      await close();
      await close();
      mongo.open();
      const slow = mongo.client();
      const connect = slow.connect.bind(slow);
      slow.connect = async () => { await Bun.sleep(50); return connect(); };
      const changes = [];
      slow.on("topologyOpening", () => changes.push("opening")).on("topologyClosed", () => changes.push("closed"));
      await stop();
      const reading = read(database);
      await close();
      await Bun.sleep(150);
      const isLeft = slow.topology !== undefined;
      await reading;
      console.log("RESULT" + JSON.stringify({ early, addresses, optionals, names, inAddress, sockets, atOpen, down, up, same, used, asked: asked.length, ended, late, again, renewed, changes, isLeft, set: { connectTimeoutMS, serverSelectionTimeoutMS, socketTimeoutMS, waitQueueTimeoutMS, appName }, limits }));
      process.exit(0);`,
  });
  symlinkSync(join(import.meta.dirname, "../node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", timeout: 20_000 });
  const { set, limits, ...result } = JSON.parse(/^RESULT(.*)$/mu.exec(stdout)?.[1] ?? "{}");
  const closed = "The database is not open. Call openDatabase() when the server starts, and send no query after close()";
  const dot = "Database names cannot contain the character '.'";
  const wrong = "The address of a MongoDB database is missing or wrong";
  const option = "The address or the settings of a MongoDB database have an unknown option";
  const messages = [wrong, wrong, option, wrong, wrong, wrong, wrong, wrong, option, option, wrong, wrong, wrong];
  assert.deepEqual(result, {
    early: closed,
    addresses: [...messages.map((message) => [message, true]), "opened"],
    optionals: [...messages, "made"],
    names: [["open", dot], ["query", "made-up"], ["query", dot], ["query", "made-up"]],
    inAddress: dot,
    sockets: [],
    atOpen: 1,
    down: false,
    up: ["ok", "ok"],
    same: true,
    used: "chosen",
    asked: 5,
    ended: ["ended", "waited"],
    late: closed,
    again: "ok",
    renewed: true,
    changes: ["opening", "closed"],
    isLeft: false,
  }, stderr);
  assert.deepEqual(set, { ...limits, appName: "made-up" });
});
