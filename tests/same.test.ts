import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "./tree.ts";

const SAME = path.join(import.meta.dirname, "../src/same.ts");
const E2E = "E2E_TELEMETRY_DISABLED=1 bunx --bun --no-install e2e run";

const project = () => ({
  "package.json": JSON.stringify({
    scripts: { check: "jigo check" },
    type: "module",
    name: "shop",
  }),
  ".claude/skills/verify-shop/scripts/app.mjs": "",
  "bunfig.toml":
    '[install]\nexact = true\n\n[test]\npreload = ["@mapringg/jigo/sealed"]\n',
  ".gitignore": "node_modules/\nspecial\n",
  ".claude/skills/verify-shop/SKILL.md": "# Verify\n",
  "apps/api/package.json": JSON.stringify({
    name: "api",
    dependencies: { hono: "4.0.0" },
    scripts: { dev: "bun dev.ts", start: "bun first.ts && bun src/server.ts" },
  }),
  "apps/web/package.json": JSON.stringify({
    name: "web",
    dependencies: { "@tanstack/react-router": "1.0.0" },
    scripts: {
      dev: "vite",
      preview: "vite preview",
      "maps:sync": "bun maps.ts",
    },
  }),
  "apps/web/e2e.config.ts": "export default {};\n",
});

function run(cwd: string, name: string): string[] {
  const code = `const same = await import(${JSON.stringify(SAME)}); console.log(JSON.stringify((await same.${name}()) ?? []));`;
  const { status, stdout, stderr } = spawnSync("bun", ["-e", code], {
    cwd,
    encoding: "utf8",
  });
  expect(status, stderr).toBe(0);
  return JSON.parse(stdout);
}

test("fix writes what is the same in every project, and leaves what a person must decide", () => {
  expect.hasAssertions();
  const cwd = tree(project());
  const before = run(cwd, "sameProblems");
  for (const file of [
    "package.json",
    "apps/api/package.json",
    "apps/web/package.json",
    "bunfig.toml",
    ".gitignore",
    "t3.json",
    ".vscode/settings.json",
    ".codex/skills/verify-shop",
  ]) {
    expect(
      before.some((problem) => problem.startsWith(`${file}: `)),
      file,
    ).toBe(true);
  }

  run(cwd, "repairSame");
  expect(run(cwd, "sameProblems")).toStrictEqual([
    'apps/web/package.json: Set the script dev to "bun --bun vite dev", as in every project. Other steps may stand beside it, joined with &&.',
  ]);

  const read = (file: string) => readFileSync(path.join(cwd, file), "utf8");
  const root = JSON.parse(read("package.json"));
  expect(Object.keys(root)).toStrictEqual([
    "name",
    "private",
    "type",
    "scripts",
  ]);
  expect(root.scripts.app).toBe(
    "bun .claude/skills/verify-shop/scripts/app.mjs",
  );
  expect(root.scripts.test).toBe("jigo test");
  expect(root.scripts.e2e).toBe(
    "bun run --sequential --no-exit-on-error --workspaces --if-present e2e",
  );
  expect(JSON.parse(read("apps/web/package.json")).scripts["e2e:report"]).toBe(
    `${E2E} --video on`,
  );
  expect(read("bunfig.toml")).toMatch(
    /^env = false\n\n\[install\]\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = \["@mapringg\/jigo"\]\nexact = true\n/u,
  );
  expect(read(".gitignore")).toMatch(
    /^node_modules\n[^]*\nnode_modules\/\nspecial\n$/u,
  );
  expect(readlinkSync(path.join(cwd, ".gemini/skills/verify-shop"))).toBe(
    "../../.claude/skills/verify-shop",
  );

  const repaired = read("package.json");
  run(cwd, "repairSame");
  expect(read("package.json")).toBe(repaired);
});

test("fix writes the shared code into each app that has or imports it, and nowhere else", () => {
  expect.hasAssertions();
  const cwd = tree({
    ...project(),
    "apps/api/src/lib/timer.ts": "export const sleep = 1;\n",
    "apps/web/src/a.ts": 'import { sleep } from "#/lib/timer.ts";\n',
    "apps/liff/package.json": JSON.stringify({
      name: "liff",
      dependencies: { "@tanstack/react-router": "1.0.0" },
    }),
    "apps/liff/src/a.ts": "export const a = 1;\n",
  });
  const wrong = () =>
    run(cwd, "sameProblems").filter((problem) =>
      problem.includes("jigo writes this file"),
    );
  expect(wrong().map((problem) => problem.split(":")[0])).toStrictEqual([
    "apps/api/src/lib/timer.ts",
    "apps/web/src/lib/timer.ts",
  ]);
  run(cwd, "repairSame");
  expect(wrong()).toStrictEqual([]);
  const wanted = readFileSync(
    path.join(import.meta.dirname, "../src/shared/timer.ts"),
    "utf8",
  );
  for (const app of ["api", "web"]) {
    expect(
      readFileSync(path.join(cwd, `apps/${app}/src/lib/timer.ts`), "utf8"),
    ).toBe(wanted);
  }
  expect(existsSync(path.join(cwd, "apps/liff/src/lib/timer.ts"))).toBe(false);
});

test("shared code brings the shared code that it imports", () => {
  expect.hasAssertions();
  const cwd = tree({
    ...project(),
    "apps/api/src/a.ts": 'import { stopOnSignals } from "#/lib/stop.ts";\n',
  });
  run(cwd, "repairSame");
  for (const name of ["log", "stop", "timer"]) {
    const file = path.join(cwd, `apps/api/src/lib/${name}.ts`);
    expect(statSync(file).size).toBeGreaterThan(0);
  }
  expect(
    run(cwd, "sameProblems").filter((problem) =>
      problem.includes("jigo writes this file"),
    ),
  ).toStrictEqual([]);
});

test("the shared request log names the route and the code, never the address, and skips /health", () => {
  expect.hasAssertions();
  const shared = path.join(import.meta.dirname, "../src/shared");
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(
      path.join(import.meta.dirname, "../dev/example-lib/error-codes.ts"),
      "utf8",
    ),
    ...Object.fromEntries(
      ["errors", "json-only", "log", "request-log"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(path.join(shared, `${name}.ts`), "utf8"),
      ]),
    ),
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
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
  });
  const lines = stdout
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .map((line) => JSON.parse(line));
  expect(
    lines.map(({ message, method, route, status, code }) => [
      message,
      method,
      route,
      status,
      code,
    ]),
    stderr,
  ).toStrictEqual([
    ["request", "GET", "/people/:id", 404, "not_found"],
    ["request", "GET", "unknown", 404, "not_found"],
    ["request", "GET", "/mcp/*", 200, undefined],
    ["request", "POST", "/people", 200, undefined],
    ["request", "POST", "/people", 400, "invalid_request"],
  ]);
  for (const { requestId, durationMs } of lines) {
    expect(requestId).toStrictEqual(expect.stringMatching(/./u));
    expect(durationMs).toBeGreaterThanOrEqual(0);
  }
  expect(stdout).not.toMatch(/ann@example|secret-address/u);
});

const error = (code: string, message: string, more = {}) => ({
  error: { code, message, ...more, requestId: "r1" },
});

test("the shared checks open only the listed addresses, and refuse a change from another website", () => {
  expect.hasAssertions();
  const shared = path.join(import.meta.dirname, "../src/shared");
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(
      path.join(import.meta.dirname, "../dev/example-lib/error-codes.ts"),
      "utf8",
    ),
    ...Object.fromEntries(
      ["errors", "log", "other-sites", "public-path"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(path.join(shared, `${name}.ts`), "utf8"),
      ]),
    ),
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
      for (const headers of [own, other, {}, { "sec-fetch-site": "cross-site" }, { ...own, "sec-fetch-site": "cross-site" }, { ...other, "sec-fetch-site": "same-origin" }])
        json.push((await app.request("/", { method: "POST", body: "{}", headers: { ...headers, "content-type": "application/json" } })).status);
      json.push((await app.request("/", { headers: { ...other, "sec-fetch-site": "cross-site" } })).status);
      console.log(JSON.stringify({ open, statuses, json }));`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
  });
  expect(stdout.trim(), stderr).toBe(
    JSON.stringify({
      open: [200, 401, 200, 200, 401, 404],
      statuses: [200, 403, 200, 200, 403, 200, 403, 403, 403, 200, 200, 403],
      json: [200, 403, 200, 403, 200, 200, 200],
    }),
  );
});

test("the shared errors answer in one form, and log only what the server could not do", () => {
  expect.hasAssertions();
  const shared = path.join(import.meta.dirname, "../src/shared");
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/error-codes.ts": readFileSync(
      path.join(import.meta.dirname, "../dev/example-lib/error-codes.ts"),
      "utf8",
    ),
    ...Object.fromEntries(
      ["errors", "log"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(path.join(shared, `${name}.ts`), "utf8"),
      ]),
    ),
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
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
  });
  const [, answers = ""] = stdout.split("ANSWERS");
  expect(answers, stderr).not.toBe("");
  expect(JSON.parse(answers)).toStrictEqual([
    [
      400,
      "5",
      error("invalid_request", "No.", { details: { missing: ["a"] } }),
    ],
    [503, null, error("unavailable", "The service is unavailable.")],
    [503, null, error("unavailable", "The service is unavailable.")],
    [500, null, error("internal", "Something went wrong.")],
    [400, null, error("invalid_request", "The request is invalid.")],
    [404, null, error("not_found", "The resource was not found.")],
  ]);
  const lines = `${stdout}${stderr}`
    .split("\n")
    .filter((line) => line.includes("request failed"));
  expect(lines.map((line) => JSON.parse(line).code)).toStrictEqual([
    "unavailable",
    "internal",
  ]);
  expect(lines[0]).toMatch(/cable/u);
});

test("the shared JSON helpers check what they read, and answer broken text without throwing", () => {
  expect.hasAssertions();
  const code = `
    const { parseJson, safeParseJson, stringifyJson } = await import(${JSON.stringify(path.join(import.meta.dirname, "../src/shared/json.ts"))});
    const check = (value) => { if (typeof value !== "number") throw new Error("no number"); return value; };
    const schema = { parse: check, safeParse: (value) => typeof value === "number" ? { success: true, data: value } : { success: false, error: "no number" } };
    const thrown = (run) => { try { run(); return false; } catch { return true; } };
    console.log(JSON.stringify([parseJson(schema, "1"), thrown(() => parseJson(schema, "{")), thrown(() => parseJson(schema, "[]")), safeParseJson(schema, "2").data, safeParseJson(schema, "{").success, safeParseJson(schema, "[]").success, stringifyJson({ a: 1 })]));`;
  const { stdout } = spawnSync("bun", ["-e", code], {
    cwd: tree({}),
    encoding: "utf8",
  });
  expect(JSON.parse(stdout)).toStrictEqual([
    1,
    true,
    true,
    2,
    false,
    false,
    '{"a":1}',
  ]);
});

test(
  "the shared server start answers a failure without its text, waits for a slow answer and closes a silent connection",
  { timeout: 30_000 },
  () => {
    expect.hasAssertions();
    const lib = path.join(import.meta.dirname, "../src/shared");
    const cwd = tree({
      "package.json": JSON.stringify({
        type: "module",
        imports: { "#/lib/*": "./lib/*" },
      }),
      ...Object.fromEntries(
        ["log", "serve"].map((name) => [
          `lib/${name}.ts`,
          readFileSync(path.join(lib, `${name}.ts`), "utf8").replace(
            "_SECONDS = 255",
            "_SECONDS = 1",
          ),
        ]),
      ),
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
    const { status, stdout, stderr } = spawnSync("bun", ["a.ts"], {
      cwd,
      encoding: "utf8",
    });
    expect(status).toBe(0);
    expect(stdout + stderr).not.toMatch(/0812345678/u);
    const [good, bad, slow, closed] = JSON.parse(
      stdout.trim().split("\n").at(-1) ?? "",
    );
    expect(good).toStrictEqual([200, "ok"]);
    expect([slow, closed]).toStrictEqual([
      [200, "ok"],
      [true, true],
    ]);
    expect(bad[0]).toBe(500);
    expect(JSON.parse(bad[1]).error.code).toBe("internal");
  },
);

test("the shared logger hides what may quote customer data, and never throws", () => {
  expect.hasAssertions();
  const code = `
    const { extendLog, log } = await import(${JSON.stringify(path.join(import.meta.dirname, "../src/shared/log.ts"))});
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
  const { status, stdout, stderr } = spawnSync("bun", ["-e", code], {
    cwd: tree({}),
    encoding: "utf8",
  });
  expect(status).toBe(0);
  expect(stdout + stderr).not.toMatch(/0812345678|key|Neil/u);
  const lines = stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(lines).toHaveLength(26);
  expect([lines[24].message, lines[24].traceId]).toStrictEqual(["traced", "t"]);
  expect(lines[0].error.message).toBe("At https://host.co");
  expect(lines[0].error.cause.errno).toBe("23505");
  expect(lines[1].error.cause.type).toBe("AI_JSONParseError");
  expect(lines[14].error.message).toBe("LINE said 400");
  expect(lines[15].unreadable).toBe(true);
  expect(lines[16].context.errors[0].type).toBe("Error");
  expect(lines[17].error.message).toBe("Failed for https://host.co b");
  expect(lines[21].error.cause.stack).toMatch(/^at /u);
  expect(lines[22].error.type).toBe("Error");
  expect([lines[23].message, lines[23].context.type]).toStrictEqual([
    "changed",
    "Error",
  ]);
  expect([
    lines[12].error.statusCode,
    lines[12].error.isRetryable,
    lines[13].url,
  ]).toStrictEqual([429, true, "https://host.co"]);
});

test("a script has a standard name or an area, and an app has no .gitignore and no second way to import", () => {
  expect.hasAssertions();
  const files = project();
  const web = JSON.parse(files["apps/web/package.json"]);
  const cwd = tree({
    ...files,
    "apps/web/.gitignore": "dist\n",
    "apps/web/package.json": JSON.stringify({
      ...web,
      imports: { "#/*.ts": "./src/*.ts" },
      scripts: { ...web.scripts, icons: "bun icons.ts" },
    }),
  });
  run(cwd, "repairSame");
  const problems = run(cwd, "sameProblems").join("\n");
  expect(problems).toMatch(
    /^apps\/web\/package\.json: Name the script icons <area>:<verb>/mu,
  );
  expect(problems).toMatch(
    /^apps\/web\/package\.json: Write "#\/\*": "\.\/src\/\*" in imports/mu,
  );
  expect(problems).toMatch(/^apps\/web\/\.gitignore: Move what is special/mu);
  expect(problems).not.toMatch(/maps:sync/u);
});

test("a stale install is named", () => {
  expect.hasAssertions();
  const cwd = tree({
    ...project(),
    "bun.lock": '"@mapringg/jigo": ["@mapringg/jigo@4.6.0", ""]',
  });
  const home = tree({ "package.json": '{ "version": "4.5.0" }' });
  cpSync(path.join(import.meta.dirname, "../src"), path.join(home, "src"), {
    recursive: true,
  });
  const code = `console.log((await (await import(${JSON.stringify(path.join(home, "src/same.ts"))})).sameProblems())[0]);`;
  const { stdout } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  expect(stdout.trim()).toBe(
    "bun.lock: Run bun install. jigo 4.5.0 is installed, and this project uses 4.6.0.",
  );
});

const same = (cwd: string, file: string) =>
  run(cwd, "sameProblems").filter((problem) => problem.startsWith(`${file}: `));

test("fix keeps the settings that a project wrote, and Bun can still read them", () => {
  expect.hasAssertions();
  for (const [before, after, left] of [
    [
      "env = true\n[install]\nexact = false\n",
      'env = true\n[install]\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\nexact = false\n',
      2,
    ],
    [
      "smol = true\n",
      'env = false\n\nsmol = true\n\n[install]\nexact = true\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\n',
      0,
    ],
    [
      "  [ install ]\nexact = true\n",
      'env = false\n\n[ install ]\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\nexact = true\n',
      0,
    ],
    ["install.exact = true\n", "install.exact = true\n", 3],
    [
      "[test]\nenv = false\n",
      'env = false\n\n[test]\nenv = false\n\n[install]\nexact = true\nminimumReleaseAge = 86400\nminimumReleaseAgeExcludes = ["@mapringg/jigo"]\n',
      0,
    ],
  ] as const) {
    const cwd = tree({ ...project(), "bunfig.toml": before });
    run(cwd, "repairSame");
    expect(readFileSync(path.join(cwd, "bunfig.toml"), "utf8")).toBe(after);
    expect(same(cwd, "bunfig.toml")).toHaveLength(left);
  }
});

test("fix keeps custom scripts, files and ignore rules, and names them", () => {
  expect.hasAssertions();
  const own = '{ "scripts": [] }';
  const files = project();
  const root = JSON.parse(files["package.json"]);
  const cwd = tree({
    ...files,
    "package.json": JSON.stringify({
      ...root,
      scripts: { test: "bun generate.ts && jigo test" },
    }),
    "t3.json": own,
    ".gitignore": "*.example\n.env*\n!audit.log\n!dev-*\n*.pem\n",
  });
  run(cwd, "repairSame");
  expect(
    JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8")).scripts
      .test,
  ).toBe("bun generate.ts && jigo test");
  expect(readFileSync(path.join(cwd, "t3.json"), "utf8")).toBe(own);
  expect(same(cwd, "package.json").join(",")).toMatch(
    /Set the script test to "jigo test"/u,
  );
  expect(same(cwd, "t3.json").join(",")).toMatch(/Make this the same/u);
  spawnSync("git", ["init", "-q"], { cwd });
  const { stdout } = spawnSync(
    "git",
    [
      "check-ignore",
      "audit.log",
      ".env.example",
      ".env",
      "a.log",
      "dev-key.pem",
    ],
    { cwd, encoding: "utf8" },
  );
  expect(stdout.trim().split("\n")).toStrictEqual([
    ".env",
    "a.log",
    "dev-key.pem",
  ]);
});

test("fix writes nothing through a link", () => {
  expect.hasAssertions();
  const outside = tree({ "t3.json": "{}" });
  const cwd = tree(project());
  symlinkSync(path.join(outside, "t3.json"), path.join(cwd, "t3.json"));
  const before = readFileSync(path.join(cwd, "package.json"), "utf8");
  run(cwd, "repairSame");
  expect(readFileSync(path.join(outside, "t3.json"), "utf8")).toBe("{}");
  expect(readFileSync(path.join(cwd, "package.json"), "utf8")).toBe(before);
  expect(same(cwd, "t3.json").join(",")).toMatch(/Replace this link/u);

  const other = tree(project());
  symlinkSync(outside, path.join(other, ".codex"));
  run(other, "repairSame");
  expect(readdirSync(outside)).toStrictEqual(["t3.json"]);
  expect(same(other, ".codex").join(",")).toMatch(/Replace this link/u);
});

test("fix stops at linked apps and packages folders, before anything is written or formatted", () => {
  expect.hasAssertions();
  for (const name of ["apps", "packages"]) {
    const files = {
      ...project(),
      "packages/shared/package.json": '{ "name": "@repo/shared" }',
      "scripts/a.mjs": "const  a=1",
    };
    const cwd = tree(files);
    const outside = tree({});
    renameSync(path.join(cwd, name), path.join(outside, name));
    symlinkSync(path.join(outside, name), path.join(cwd, name));
    spawnSync("git", ["init", "-q"], { cwd });
    const { status, stderr } = spawnSync(
      "bun",
      [path.join(import.meta.dirname, "../src/cli.ts"), "fix"],
      { cwd, encoding: "utf8" },
    );
    expect(status).toBe(1);
    expect(stderr).toMatch(new RegExp(`^${name}: Replace this link`, "u"));
    for (const [file, text] of Object.entries(files)) {
      expect(readFileSync(path.join(cwd, file), "utf8"), file).toBe(text);
    }
  }
});

test("fix leaves an [install] inside a text alone, and the check sees a rule that hides .env.example", () => {
  expect.hasAssertions();
  const text = 'note = """\n[install]\n"""\n';
  const cwd = tree({
    ...project(),
    "bunfig.toml": text,
    ".gitignore": ".env*\n.env.*\n",
  });
  spawnSync("git", ["init", "-q"], { cwd });
  run(cwd, "repairSame");
  expect(readFileSync(path.join(cwd, "bunfig.toml"), "utf8")).toBe(text);
  expect(same(cwd, ".gitignore").join(",")).toMatch(
    /after every rule that hides \.env\.example/u,
  );
});

test("the launcher must exist, and links must lead to the skill of their name", () => {
  expect.hasAssertions();
  const cwd = tree({
    ...project(),
    ".claude/skills/other/SKILL.md": "# Other\n",
    ".codex/skills/other/SKILL.md": "# Copy\n",
  });
  symlinkSync("nowhere", path.join(cwd, ".codex/skills/verify-shop"));
  mkdirSync(path.join(cwd, ".gemini/skills"), { recursive: true });
  symlinkSync(
    "../../.claude/skills/other",
    path.join(cwd, ".gemini/skills/verify-shop"),
  );
  for (const link of [
    ".codex/skills/verify-shop",
    ".gemini/skills/verify-shop",
    ".codex/skills/other",
  ]) {
    expect(same(cwd, link)).toHaveLength(1);
  }
  run(cwd, "repairSame");
  expect(readlinkSync(path.join(cwd, ".codex/skills/verify-shop"))).toBe(
    "../../.claude/skills/verify-shop",
  );
  expect(readlinkSync(path.join(cwd, ".gemini/skills/verify-shop"))).toBe(
    "../../.claude/skills/other",
  );
  expect(same(cwd, ".gemini/skills/verify-shop").join(",")).toMatch(
    /Delete this link/u,
  );
  expect(lstatSync(path.join(cwd, ".codex/skills/other")).isDirectory()).toBe(
    true,
  );
  expect(same(cwd, ".codex/skills/other").join(",")).toMatch(
    /Delete this copy/u,
  );
  expect(same(cwd, "package.json")).toHaveLength(0);
  rmSync(path.join(cwd, ".claude/skills/verify-shop/scripts"), {
    recursive: true,
  });
  expect(same(cwd, "package.json").join(",")).toMatch(
    /Add \.claude\/skills\/verify-shop\/scripts\/app\.mjs/u,
  );
});

test("fix writes a new file in place of a hard link, and stops at a linked app", () => {
  expect.hasAssertions();
  const outside = tree(project());
  const names = [
    "package.json",
    "bunfig.toml",
    ".gitignore",
    "apps/api/package.json",
  ] as const;
  const cwd = tree(project());
  for (const name of names) {
    rmSync(path.join(cwd, name));
    linkSync(path.join(outside, name), path.join(cwd, name));
  }
  run(cwd, "repairSame");
  for (const name of names) {
    expect(readFileSync(path.join(outside, name), "utf8"), name).toBe(
      project()[name],
    );
    expect(readFileSync(path.join(cwd, name), "utf8"), name).not.toBe(
      project()[name],
    );
  }

  const other = tree(project());
  symlinkSync(path.join(outside, "apps/web"), path.join(other, "apps/site"));
  expect(run(other, "repairSame").join(",")).toMatch(
    /^apps\/site: Replace this link/u,
  );
  expect(readFileSync(path.join(other, "package.json"), "utf8")).toBe(
    project()["package.json"],
  );
});

test("the check asks Git whether .env stays out and .env.example stays in", () => {
  expect.hasAssertions();
  for (const [text, problem] of [
    [" .env*\n!.env.example\n", /^$/u],
    [".env*\n!.env.example\n*.example\n", /hides \.env\.example/u],
    [".env*\n!.env.example\n!.env.local\n", /Ignore \.env\.local/u],
    [".env*\n!.env.example\n!apps/web/.env\n", /Ignore apps\/web\/\.env\./u],
    [
      ".env*\n!.env.example\napps/web/*.example\n",
      /hides apps\/web\/\.env\.example/u,
    ],
  ] as const) {
    const cwd = tree({
      ...project(),
      ".gitignore": text,
      "apps/เว็บ/package.json": "{}",
    });
    spawnSync("git", ["init", "-q"], { cwd });
    run(cwd, "repairSame");
    const { stdout } = spawnSync("git", ["check-ignore", ".env"], {
      cwd,
      encoding: "utf8",
    });
    expect(stdout.trim()).toBe(".env");
    const found = same(cwd, ".gitignore").join(",");
    expect(found).toMatch(problem);
  }
});

test("the shared settings reader treats empty text as not set, and names every wrong setting without its value", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/server-env.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/server-env.ts"),
      "utf8",
    ),
    "run.ts": `
      import { z } from "zod";
      import { readEnv, serverEnv } from "#/lib/server-env.ts";
      console.log(JSON.stringify(readEnv(z.object({ ...serverEnv, KEY: z.string().min(8).refine((key) => !key.includes("bad"), { error: ({ input }) => "not " + input }), PLACE: z.string().refine((place) => new URL(place)).optional() }))));`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const read = (env: Readonly<Record<string, string>>) =>
    spawnSync("bun", ["run.ts"], {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
    });
  const { stdout, stderr } = read({
    PORT: "",
    HOST: " ",
    KEY: " long-enough ",
  });
  expect(JSON.parse(stdout || "{}"), stderr).toStrictEqual({
    NODE_ENV: "production",
    HOST: "",
    PORT: 4000,
    SHUTDOWN_TIMEOUT_MS: 20_000,
    KEY: " long-enough ",
  });
  const wrong = read({ PORT: "99999", KEY: "secret" });
  expect(wrong.status).toBe(1);
  expect(wrong.stderr).toMatch(
    /These settings are missing or wrong: PORT \(too_big\), KEY \(too_small\)/u,
  );
  expect(wrong.stderr).not.toMatch(/99999|"secret"/u);
  const told = read({ KEY: "bad-secret-key" }).stderr;
  expect(told).toMatch(/missing or wrong: KEY \(custom\)$/mu);
  const thrown = read({ KEY: "long-enough", PLACE: "secret place" }).stderr;
  expect(thrown).toMatch(/A check of the settings failed/u);
  expect(told + thrown).not.toMatch(/bad-secret-key|secret place/u);
});

const theme = (text: string) =>
  `:root { --text-not-a-size: 1px; }\n@theme inline {\n  --text-caption: 13px;\n  --text-caption--line-height: 18px;\n  --color-other: var(--text-caption);\n  @keyframes a { 50% { opacity: 0; } }\n  --radius-low: 4px;\n  --inset-shadow-frame: 0 0;\n${text}}\n@utility truncate {\n  overflow: hidden;\n}\n`;

test("the shared settings file is read by a server that asks for it, but never in a test", () => {
  expect.hasAssertions();
  const cwd = tree({
    ".env": "FROM_FILE=yes\nGIVEN=file\n",
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/settings-file.ts"),
      "utf8",
    ),
    "run.ts":
      'import { loadSettingsFile } from "./settings-file.ts"; await loadSettingsFile(); console.log(process.env.FROM_FILE, process.env.GIVEN);',
  });
  const read = (NODE_ENV: string) =>
    spawnSync("bun", ["run.ts"], {
      cwd,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIVEN: "shell",
        NODE_ENV,
      },
    }).stdout.trim();
  expect(read("production")).toBe("yes shell");
  expect(read("test")).toBe("undefined shell");
});

const CN_USER = 'import { cn } from "#/lib/cn.ts";\n';

function cnOf(cwd: string, folder: string, ...classes: string[]) {
  const code = `const { cn } = await import(${JSON.stringify(path.join(cwd, folder, "src/lib/cn.ts"))}); console.log(${JSON.stringify(classes)}.map((each) => cn(each)).join("|"));`;
  const { stdout, stderr } = spawnSync("bun", ["-e", code], {
    cwd,
    encoding: "utf8",
  });
  expect(stderr).toBe("");
  return stdout.trim().split("|");
}

function withTheme(files: Readonly<Record<string, string>>) {
  const cwd = tree({ ...project(), "apps/web/src/a.tsx": CN_USER, ...files });
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  run(cwd, "repairSame");
  return cwd;
}

test("fix writes one cn that knows the names in the theme, and names a stale one", () => {
  expect.hasAssertions();
  const css = "apps/web/src/globals.css";
  const file = "apps/web/src/lib/cn.ts";
  const cwd = withTheme({ [css]: theme("") });
  expect(existsSync(path.join(cwd, "apps/api/src/lib/cn.ts"))).toBe(false);
  expect(readFileSync(path.join(cwd, file), "utf8")).not.toMatch(
    /not-a-size|truncate|line-height/u,
  );
  expect(
    cnOf(
      cwd,
      "apps/web",
      "text-caption text-red-500",
      "rounded-low rounded-md",
      "inset-shadow-frame inset-shadow-red-500",
    ),
  ).toStrictEqual([
    "text-caption text-red-500",
    "rounded-md",
    "inset-shadow-frame inset-shadow-red-500",
  ]);
  expect(same(cwd, file)).toStrictEqual([]);

  const names = Array.from(
    { length: 12 },
    (_, index) => `  --text-size-${index}: 1px;\n`,
  );
  writeFileSync(path.join(cwd, css), theme(names.join("")));
  expect(same(cwd, file).join(",")).toMatch(/Run bun run fix/u);
  run(cwd, "repairSame");
  expect(same(cwd, file)).toStrictEqual([]);
  expect(readFileSync(path.join(cwd, file), "utf8")).toMatch(/"size-11",/u);
  expect(
    spawnSync(
      "bun",
      ["fmt", "--no-config", "--sort-imports", "--check", file],
      { cwd },
    ).status,
  ).toBe(0);
});

const size = (name: string) => `@theme {\n  --text-${name}: 1px;\n}\n`;
const app = (name: string) =>
  JSON.stringify({
    name,
    dependencies: { "@tanstack/react-router": "1.0.0" },
  });

test("a style name that the theme takes back is a size no more", () => {
  expect.hasAssertions();
  const css = "apps/web/src/globals.css";
  const file = "apps/web/src/lib/cn.ts";
  const sizes =
    "@theme {\n  --text-brand: 13px;\n  --text-old: 12px;\n  --text-shadow-soft: 0 0;\n}\n";
  const cwd = withTheme({ [css]: sizes });
  expect(cnOf(cwd, "apps/web", "text-brand text-red-500")).toStrictEqual([
    "text-brand text-red-500",
  ]);
  writeFileSync(
    path.join(cwd, css),
    `${sizes}@theme {\n  --text-brand: initial;\n  --color-brand: red;\n}\n`,
  );
  expect(same(cwd, file).join(",")).toMatch(/Run bun run fix/u);
  run(cwd, "repairSame");
  expect(
    cnOf(cwd, "apps/web", "text-brand text-red-500", "text-old text-red-500"),
  ).toStrictEqual(["text-red-500", "text-old text-red-500"]);
  writeFileSync(
    path.join(cwd, css),
    `${sizes}@theme {\n  --text-*: initial;\n  --text-new: 1px;\n}\n`,
  );
  run(cwd, "repairSame");
  expect(
    cnOf(
      cwd,
      "apps/web",
      "text-old text-red-500",
      "text-new text-red-500",
      "text-shadow-soft text-shadow-red-500",
    ),
  ).toStrictEqual([
    "text-red-500",
    "text-new text-red-500",
    "text-shadow-soft text-shadow-red-500",
  ]);
});

const utility = (name: string, ...lines: string[]) =>
  `@utility ${name} {\n${lines.map((line) => `  ${line}\n`).join("")}}\n`;

test("each cn knows the names of its own app, of packages, and no other", () => {
  expect.hasAssertions();
  const STORE = "node_modules/.bun/moves/node_modules";
  const cwd = tree({
    ...project(),
    "apps/web/src/a.tsx": `${CN_USER}import { Card } from "@repo/ui/card";\n`,
    "apps/web/src/globals.css": `@import "tailwindcss";\n@import "@repo/ui/theme.css";\n@import "moves";\n${size("web")}`,
    "apps/mobile/package.json": app("mobile"),
    "apps/mobile/src/a.tsx": `${CN_USER}import { use } from "@repo/ui/use-press";\n`,
    "apps/mobile/src/globals.css": `@import "@repo/ui/theme.css";\n${size("mobile")}`,
    "packages/ui/package.json":
      '{ "name": "@repo/ui", "exports": { "./theme.css": "./src/theme.css", "./card": "./src/components/card.tsx", "./use-press": "./src/hooks/use-press.ts" } }',
    "packages/ui/src/theme.css": size("shared"),
    "packages/ui/src/components/card.tsx": CN_USER,
    "packages/ui/src/hooks/use-press.ts": "",
    [`${STORE}/moves/package.json`]:
      '{ "name": "moves", "exports": { ".": { "style": "./dist/a.css", "default": "./a.js" } } }',
    [`${STORE}/moves/a.js`]: "",
    [`${STORE}/moves/dist/a.css`]: `@import "deep";\n/* --text-no: 1px; } */ ${size("moves")}`,
    [`${STORE}/deep/package.json`]: '{ "name": "deep", "style": "./deep.css" }',
    [`${STORE}/deep/deep.css`]: size("deep"),
  });
  mkdirSync(path.join(cwd, "node_modules/@repo"));
  symlinkSync(
    path.join(cwd, STORE, "moves"),
    path.join(cwd, "node_modules/moves"),
  );
  symlinkSync("../../packages/ui", path.join(cwd, "node_modules/@repo/ui"));
  run(cwd, "repairSame");
  const knows = (folder: string) =>
    /text: \[(?<names>.*)\]/u.exec(
      readFileSync(path.join(cwd, folder, "src/lib/cn.ts"), "utf8"),
    )?.groups?.names;
  expect(knows("apps/web")).toBe('"shared", "deep", "moves", "web"');
  expect(knows("apps/mobile")).toBe('"shared", "mobile"');
  expect(knows("packages/ui")).toBe('"shared", "deep", "moves", "web"');
});

test("own utilities that set the same properties replace each other, and others stay", () => {
  expect.hasAssertions();
  const cwd = withTheme({
    "apps/web/src/globals.css": [
      utility("text-frame", "width: 1px;", "white-space: nowrap;"),
      utility("text-box", "white-space: nowrap;", "width: 2px;"),
      utility("drop-shadow-a", "filter: drop-shadow(0 0);"),
      utility("drop-shadow-b", "filter: drop-shadow(1px 0);"),
      utility("text-glow", "&:hover { width: 1px; white-space: nowrap; }"),
    ].join(""),
  });
  expect(
    cnOf(
      cwd,
      "apps/web",
      "text-frame text-box",
      "drop-shadow-a drop-shadow-b",
      "text-frame text-glow text-red-500",
    ),
  ).toStrictEqual([
    "text-box",
    "drop-shadow-b",
    "text-frame text-glow text-red-500",
  ]);
});

test("own utilities with a value replace each other, and a name never clashes with a built-in group", () => {
  expect.hasAssertions();
  const cwd = withTheme({
    "apps/web/src/globals.css": [
      "@utility pb-safe-* {\n  padding-bottom: calc(--spacing(--value(integer)) + 1px);\n}\n",
      "@utility pb-safe-6 {\n  padding-bottom: 6px;\n}\n",
      "@utility -tilt-* {\n  --tilt: calc(--value(integer) * -1deg);\n}\n@utility tilt-* {\n  --tilt: calc(--value(integer) * 1deg);\n}\n",
      "@utility slide {\n  --slide: 1px;\n}\n@utility drop {\n  --slide: 2px;\n}\n",
      "@utility slide-* {\n  --slide: --value(integer);\n  --more: 1;\n}\n@utility drop-* {\n  --slide: --value(integer);\n  --more: 2;\n}\n",
      "@utility gap {\n  --own: 1px;\n}\n@utility 2xl {\n  --own: 2px;\n}\n",
    ].join(""),
  });
  expect(
    cnOf(
      cwd,
      "apps/web",
      "pb-safe-4 pb-safe-8",
      "pb-safe-4 pb-safe-6",
      "pb-safe-6 pb-safe-4",
      "tilt-1 -tilt-2",
      "gap-2 gap",
      "gap 2xl",
      "gap-2 gap-4",
      "slide drop",
      "slide-1 drop-1",
    ),
  ).toStrictEqual([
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
  expect(
    spawnSync(
      "bun",
      [
        "fmt",
        "--no-config",
        "--sort-imports",
        "--check",
        "apps/web/src/lib/cn.ts",
      ],
      { cwd },
    ).status,
  ).toBe(0);
});

test("the names are the ones that Tailwind reads", () => {
  expect.hasAssertions();
  const cwd = withTheme({
    "apps/web/src/globals.css":
      '@import url(./sizes.css);\n@import "./more";\n@theme {\n  --text-*: initial;\n  --color-base: red;\n  --color-lg: blue;\n  --text-1_5: 6px;\n}\n',
    "apps/web/src/sizes.css":
      "@theme {\n  --leading-low: 1;\n}\n@utility dots {\n  background: url(data:image/png;base64,AA==);\n}\n",
    "apps/web/src/more.css":
      "@theme {\n  --radius-low: 1px;\n}\n@utility lines {\n  background: none;\n}\n",
  });
  expect(
    cnOf(
      cwd,
      "apps/web",
      "text-1.5 text-base",
      "text-1_5 text-base",
      "text-lg text-base",
      "leading-low leading-3",
      "rounded-low rounded-md",
      "dots lines",
    ),
  ).toStrictEqual([
    "text-1.5 text-base",
    "text-1_5 text-base",
    "text-base",
    "leading-3",
    "rounded-md",
    "lines",
  ]);
});

test("fix writes cn only for screens, and nothing else into packages/ui", () => {
  expect.hasAssertions();
  const own = 'export const cn = "zh-CN";\n';
  const errors = "export class UiError extends Error {}\n";
  const cwd = withTheme({
    "apps/api/src/lib/cn.ts": own,
    "apps/api/src/a.ts": CN_USER,
    "apps/web/src/a.tsx": CN_USER.replaceAll('"', "'"),
    "packages/ui/package.json": '{ "name": "@repo/ui" }',
    "packages/ui/src/a.tsx": `${CN_USER}import { UiError } from "#/lib/errors.ts";\n`,
    "packages/ui/src/lib/errors.ts": errors,
  });
  const read = (file: string) => readFileSync(path.join(cwd, file), "utf8");
  expect(read("apps/api/src/lib/cn.ts")).toBe(own);
  expect(read("packages/ui/src/lib/errors.ts")).toBe(errors);
  for (const folder of ["apps/web", "packages/ui"]) {
    expect(cnOf(cwd, folder, "p-1 p-2")).toStrictEqual(["p-2"]);
  }
  expect(same(cwd, "/lib/")).toStrictEqual([]);
});

test("an image is no color, and @theme counts inside a layer and in a package's one style", () => {
  expect.hasAssertions();
  const cwd = withTheme({
    "apps/web/src/globals.css":
      '@import "looks";\n@layer theme {\n  @theme {\n    --text-caption: 12px;\n    --background-image-hero: url("/hero.jpg");\n    --background-image-both: none;\n    --color-both: red;\n  }\n}\n',
    "apps/web/node_modules/looks/package.json":
      '{ "name": "looks", "exports": { "style": "./theme.css", "default": "./index.js" } }',
    "apps/web/node_modules/looks/theme.css":
      "@theme {\n  --text-label: 1px;\n}\n",
    "apps/web/node_modules/looks/index.js": "",
  });
  expect(
    cnOf(
      cwd,
      "apps/web",
      "bg-hero bg-red-500",
      "bg-hero bg-none",
      "bg-both bg-red-500",
      "text-caption text-red-500",
      "text-label text-red-500",
    ),
  ).toStrictEqual([
    "bg-hero bg-red-500",
    "bg-none",
    "bg-red-500",
    "text-caption text-red-500",
    "text-label text-red-500",
  ]);
});

test("a utility with a value does not take in another one whose name starts the same", () => {
  expect.hasAssertions();
  const cwd = withTheme({
    "apps/web/src/globals.css":
      "@utility flag-* {\n  width: --value(integer);\n}\n@utility flag-auto {\n  height: auto;\n}\n",
  });
  expect(
    cnOf(cwd, "apps/web", "flag-2 flag-auto", "flag-auto flag-2 flag-3"),
  ).toStrictEqual(["flag-2 flag-auto", "flag-auto flag-3"]);
});

test("a server can forget the proxies that its shell or its settings file names", () => {
  expect.hasAssertions();
  const cwd = tree({
    ".env": "HTTPS_PROXY=http://proxy.example\nKEPT=yes\n",
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/settings-file.ts"),
      "utf8",
    ),
    "run.ts":
      'import { forgetProxies, loadSettingsFile } from "./settings-file.ts"; await loadSettingsFile(); forgetProxies(); console.log(process.env.KEPT, Object.keys(process.env).filter((name) => /proxy/iu.test(name)).length);',
  });
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    http_proxy: "http://proxy.example",
    ALL_PROXY: "http://proxy.example",
  };
  expect(
    spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8", env }).stdout.trim(),
  ).toBe("yes 0");
});
