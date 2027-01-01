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
  ".claude/skills/verify-shop/scripts/app.ts": "",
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
    devDependencies: {
      "@mapringg/jigo": "1.0.0",
      "@e2e-dev/html-reporter": "1.0.0",
    },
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
    ".claude/settings.json",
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
    "bun .claude/skills/verify-shop/scripts/app.ts",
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

test("fix adds what Claude must not do, and keeps the project's own settings", () => {
  expect.hasAssertions();
  const file = ".claude/settings.json";
  const own = {
    enabledPlugins: { notes: true },
    attribution: { commit: "by a robot" },
    permissions: { allow: ["Bash(ls:*)"], deny: ["Read(a)", "Bash(pkill:*)"] },
  };
  const cwd = tree({ ...project(), [file]: JSON.stringify(own) });
  const problems = () =>
    run(cwd, "sameProblems").filter((problem) => problem.startsWith(file));
  expect(problems()).toStrictEqual([expect.stringContaining("bun run fix")]);
  run(cwd, "repairSame");
  expect(problems()).toStrictEqual([]);
  expect(JSON.parse(readFileSync(path.join(cwd, file), "utf8"))).toStrictEqual({
    $schema: "https://json.schemastore.org/claude-code-settings.json",
    enabledPlugins: { notes: true },
    attribution: { commit: "", pr: "", sessionUrl: false },
    permissions: {
      allow: ["Bash(ls:*)"],
      deny: ["Read(a)", "Bash(pkill:*)", "Bash(killall:*)", "Bash(fuser:*)"],
    },
  });
  writeFileSync(path.join(cwd, file), "{ broken");
  run(cwd, "repairSame");
  expect(problems()).toStrictEqual([`${file}: Write valid JSON.`]);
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
  const repair = () =>
    spawnSync(
      "bun",
      [
        "-e",
        `const { repairSame } = await import(${JSON.stringify(SAME)}); await repairSame();`,
      ],
      { cwd, encoding: "utf8" },
    ).stderr;
  expect(repair()).toBe(
    "apps/api/src/lib/timer.ts: Replaced, because jigo writes this file. If it held your own code, get it back from Git and put it in another file.\n",
  );
  expect(repair()).toBe("");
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

test("an app with end-to-end tests names the tools that they load", () => {
  expect.hasAssertions();
  const cwd = tree({
    ...project(),
    "apps/web/package.json": JSON.stringify({
      name: "web",
      dependencies: { "@tanstack/react-router": "1.0.0" },
      devDependencies: { "@e2e-dev/html-reporter": "1.0.0" },
    }),
  });
  expect(
    run(cwd, "sameProblems").filter((problem) =>
      problem.includes("devDependencies"),
    ),
  ).toStrictEqual([
    "apps/web/package.json: Add @mapringg/jigo to devDependencies. The end-to-end tests of this app load it from this folder.",
  ]);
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

test("the shared request log names the route and the code, never the address, and skips /health and /ready", () => {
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
        .get("/ready", (c) => c.text("ok"))
        .get("/people/:id", () => { throw new ApiError("not_found"); })
        .post("/people", defineHandler({ json: z.object({}) })((c) => c.text("made")))
        .onError(onError).notFound(onNotFound);
      await app.request("/health");
      await app.request("/ready");
      await app.request("/people/ann@example.com");
      const answer = await app.request("/secret-address", { headers: { "x-request-id": "chosen-by-caller" } });
      console.log("HEADER " + answer.headers.get("x-request-id"));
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
  expect(stdout).not.toMatch(/ann@example|secret-address|chosen-by-caller/u);
  expect(stdout).toContain("HEADER null");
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
      const routes = ["/api/sessions", "/api/auth/*", "/api/hooks/*"];
      const door = new Hono().use((c, next) => needsSignIn(c, routes) ? c.text("sign in", 401) : next());
      for (const path of ["/api/sessions", "/api/sessions/:id", "/api/auth", "/api/auth/in", "/api/authors", "/api/hooks/:id{.+}", "/api/:kind/:id"]) door.get(path, (c) => c.text("in"));
      const open = [];
      for (const path of ["/api/sessions", "/api/sessions/1", "/api/auth", "/api/auth/in", "/api/authors", "/api/unknown", "/api/hooks/1", "/api/hooks/a%0Ab"]) open.push((await door.request(path)).status);
      const app = new Hono().use(refuseOtherSites(["https://own.example"])).post("/", (c) => c.text("made")).get("/", (c) => c.text("read")).onError(onError);
      const own = { origin: "https://own.example" }, other = { origin: "https://other.example" };
      const statuses = [];
      for (const headers of [own, other, {}, { "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "cross-site" }, { ...other, authorization: "Bearer key" }, { ...other, authorization: "Bearer " }, { ...other, authorization: "Basic key" }, { ...other, authorization: "Bearer key", cookie: "a=1" }, { ...own, authorization: "Bearer key", cookie: "a=1" }, { authorization: "Bearer key", cookie: "a=1" }, { "content-type": "application/x-www-form-urlencoded" }])
        statuses.push((await app.request("/", { method: "POST", headers })).status);
      const json = [];
      for (const headers of [own, other, {}, { "sec-fetch-site": "cross-site" }, { ...own, "sec-fetch-site": "cross-site" }, { ...other, "sec-fetch-site": "same-site" }, { ...other, "sec-fetch-site": "same-origin" }, { origin: "http://own.example", "sec-fetch-site": "cross-site" }, { origin: "http://own.example" }, { ...other, host: "own.example", "x-forwarded-host": "other.example, own.example" }])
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
      open: [200, 401, 200, 200, 401, 404, 200, 401],
      statuses: [200, 403, 200, 200, 403, 200, 403, 403, 403, 200, 200, 403],
      json: [200, 403, 200, 403, 200, 403, 200, 403, 403, 403, 200],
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
      import { defineHandler } from "hono/handler";
      import { HTTPException } from "hono/http-exception";
      import { z } from "zod";
      import { ApiError, onError, onNotFound } from "#/lib/errors.ts";
      const app = new Hono().use((c, next) => { c.set("requestId", "r1"); return next(); })
        .get("/details", () => { throw new ApiError("invalid_request", { message: "No.", details: { missing: ["a"] }, headers: { "retry-after": "5" } }); })
        .get("/outside", () => { throw new ApiError("unavailable", { cause: new Error("cable") }); })
        .get("/told", () => { throw new ApiError("unavailable"); })
        .get("/unknown", () => { throw new Error("private words"); })
        .get("/wrong", defineHandler({ response: z.object({ createdAt: z.string() }) })(() => ({ createdAt: 5 })))
        .get("/teapot", () => { throw new HTTPException(418); })
        .onError(onError).notFound(onNotFound);
      const answers = [];
      for (const path of ["details", "outside", "told", "unknown", "wrong", "teapot", "none"]) {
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
    "internal",
  ]);
  expect(lines[0]).toMatch(/cable/u);
  expect(lines[2]).toMatch(/"issues":\[\{"path":"createdAt"/u);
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
      const read = async (path) => { const answer = await fetch(new URL(path, server.url)); return [answer.status, await answer.text(), answer.headers.get("cache-control")]; };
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
    expect(good).toStrictEqual([200, "ok", null]);
    expect([slow, closed]).toStrictEqual([
      [200, "ok", null],
      [true, true],
    ]);
    expect([bad[0], bad[2]]).toStrictEqual([500, "private, no-store"]);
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
    /Add \.claude\/skills\/verify-shop\/scripts\/app\.ts/u,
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
      'import { loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); console.log(process.env.FROM_FILE, process.env.GIVEN);',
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

test("the shared test starts each test at one time, and puts back the time, the settings and the log after its clean-ups", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "env.ts":
      'export const env: { LIMIT: string; EXTRA?: string; RELAY?: string } = { LIMIT: "file" };\n',
    "lib/test.fixture.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/test.fixture.ts"),
      "utf8",
    ),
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
      const other = test.extend<{ now: Date }>({ now: new Date("2001-02-03T00:00:00Z") });
      other("starts at its own time", () => {
        expect(new Date().toISOString()).toBe("2001-02-03T00:00:00.000Z");
      });
    `,
    "b.test.ts": `
      import { expect, test } from "vitest";
      import { env } from "#/env.ts";
      test("the next file has the real time and the old settings", () => {
        expect([env.LIMIT, env.EXTRA ?? env.RELAY, new Date().getUTCFullYear() === 2001]).toEqual(["file", undefined, false]);
        expect(performance.timeOrigin + performance.now() - Date.now()).toBeLessThan(60_000);
      });
    `,
  });
  const { status, stdout, stderr } = spawnSync(
    "bun",
    ["test", "./a.test.ts", "./b.test.ts"],
    {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    },
  );
  expect(status, stderr).toBe(0);
  expect(stderr).toMatch(/5 pass\n 0 fail/u);
  expect(stdout + stderr).toMatch(/relay closes with file relay/u);
});

test("a setting changed by a test and by its file comes back right in the next test and the next file", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "env.ts":
      'export const env: { LIMIT: string; RELAY?: string; TOKEN?: string } = { LIMIT: "real", TOKEN: "real" };\n',
    "lib/test.fixture.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/test.fixture.ts"),
      "utf8",
    ),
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
  const { status, stdout, stderr } = spawnSync(
    "bun",
    ["test", "./a.test.ts", "./b.test.ts"],
    {
      cwd,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    },
  );
  expect(status, stderr).toBe(0);
  expect(stdout + stderr).toMatch(/relay closes with relay relay/u);
});

test("a fixture that waits in its clean-up can take the real timers back", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "env.ts": "export const env = {};\n",
    "lib/test.fixture.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/test.fixture.ts"),
      "utf8",
    ),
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
  const { status, stdout, stderr } = spawnSync("bun", ["test", "./a.test.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
  expect(status, stderr).toBe(0);
  expect(stdout + stderr).toMatch(/closed\n[^]*closed\n/u);
});

test("stubEnv takes undefined only for a setting that may be absent", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "type": "module" }',
    "tsconfig.json": JSON.stringify({
      extends: path.join(import.meta.dirname, "../tsconfig.json"),
      compilerOptions: {
        types: ["node", "bun-types", "bun-types/vitest"],
        paths: { "#/*": ["./*"] },
      },
      include: ["."],
    }),
    "env.ts":
      'export const env: { LIMIT: string; TOKEN?: string } = { LIMIT: "1" };\n',
    "lib/test.fixture.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/test.fixture.ts"),
      "utf8",
    ),
    "a.ts":
      'import { stubEnv } from "#/lib/test.fixture.ts";\nstubEnv({ TOKEN: undefined, LIMIT: "2" });\nstubEnv({ TOKEN: "a" });\nstubEnv({ LIMIT: undefined });\nstubEnv({ OTHER: "a" });\n',
  });
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout } = spawnSync(
    path.join(cwd, "node_modules/.bin/tsc"),
    ["--noEmit", "--pretty", "false", "-p", "."],
    { cwd, encoding: "utf8" },
  );
  expect(stdout.match(/^\S+\(\d+/gmu), stdout).toStrictEqual([
    "a.ts(4",
    "a.ts(5",
  ]);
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
      "@utility enter-start {\n  &:dir(ltr) { --enter: -100%; }\n  &:dir(rtl) { --enter: 100%; }\n}\n",
      `@utility enter-start-* {\n  @supports not selector(:dir(ltr)) {\n    &:where([dir="ltr"] *) { --enter: --value(integer); }\n    &:where([dir="rtl"] *) { --enter: --value(integer); }\n  }\n  &:where(:dir(ltr), [dir="ltr"]) { --enter: --value(integer); }\n  &:where(:dir(rtl), [dir="rtl"]) { --enter: --value(integer); }\n}\n`,
      "@utility enter-left {\n  --enter: -100%;\n}\n@utility enter-rtl {\n  &:dir(rtl) { --enter: 1%; }\n}\n",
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
      "enter-start enter-start-4",
      "enter-start-4 enter-left",
      "enter-left enter-rtl",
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
    "enter-start-4",
    "enter-left",
    "enter-left enter-rtl",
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

const long = (length: number, start: string) => `${start}-`.padEnd(length, "a");

test("long names are written as the formatter writes them", () => {
  expect.hasAssertions();
  const file = "apps/web/src/lib/cn.ts";
  const lengths = Array.from({ length: 40 }, (_, index) => index + 40);
  const cwd = withTheme({
    "apps/web/src/globals.css": lengths
      .flatMap((length) => [
        utility(long(length, "bg"), `--a-${length}: 1px;`),
        `@utility ${long(length, "fill")}-* {\n  --b-${length}: --value(integer);\n}\n`,
        `@theme {\n  --radius-${long(length, "r")}: 1px;\n}\n`,
      ])
      .join(""),
  });
  const { status, stdout } = spawnSync(
    "bun",
    ["fmt", "--no-config", "--sort-imports", "--check", file],
    { cwd, encoding: "utf8" },
  );
  expect(status, stdout).toBe(0);
});

test("the names are the ones that Tailwind reads", () => {
  expect.hasAssertions();
  const cwd = withTheme({
    "apps/web/src/globals.css":
      '@import url(./sizes.css);\n@import "./more";\n@theme {\n  --text-*: initial;\n  --color-base: red;\n  --color-lg: blue;\n  --text-1_5: 6px;\n  --text-2\\.5: 7px;\n}\n@import "tokens.css";\n',
    "apps/web/src/tokens.css": "@theme {\n  --shadow-low: 0 0;\n}\n",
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
      "text-2.5 text-base",
      "shadow-low shadow-red-500 shadow-md",
      "text-lg text-base",
      "leading-low leading-3",
      "rounded-low rounded-md",
      "dots lines",
    ),
  ).toStrictEqual([
    "text-1.5 text-base",
    "text-1_5 text-base",
    "text-2.5 text-base",
    "shadow-red-500 shadow-md",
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
      'import { forgetProxies, loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); forgetProxies(); console.log(process.env.KEPT, Object.keys(process.env).filter((name) => /proxy/iu.test(name)).length);',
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

const scriptProblems = (scripts: Readonly<Record<string, string>>) =>
  same(
    tree({
      ...project(),
      "apps/api/package.json": JSON.stringify({
        name: "api",
        private: true,
        dependencies: { hono: "4.0.0" },
        scripts: { start: "bun src/server.ts", ...scripts },
      }),
    }),
    "apps/api/package.json",
  );

test("an API's scripts start the server in one of the exact ways, and a starter of its own is free", () => {
  expect.hasAssertions();
  const server = "NODE_ENV=development bun --watch src/server.ts";
  for (const dev of [
    server,
    "bun ../../scripts/stores.mjs && NODE_ENV=development SHUTDOWN_TIMEOUT_MS=1 bun --watch --no-clear-screen src/server.ts",
    `bun scripts/tool.ts export all && DEBUG=1 bun scripts/seed.ts && ${server}`,
    `bun scripts/a.ts  &&  ${server}`,
    `DB_PORT=1 bun scripts/db.ts --PORT=2 && ${server}`,
    `bun lint src/server.ts && ${server}`,
    "bun src/commands/dev.ts",
    "bun run start:guarded",
    `bun start.ts && ${server}`,
    "NODE_ENV=development bun src/commands/dev.ts",
    "export TZ=UTC && bun src/commands/dev.ts",
  ]) {
    expect(scriptProblems({ dev }), dev).toStrictEqual([]);
  }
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
  ]) {
    expect(scriptProblems({ dev }).join(","), dev).toMatch(
      /Start the server in the script dev with "NODE_ENV=development bun --watch src\/server\.ts"/u,
    );
  }
  for (const dev of [
    "PORT=4100 bun --watch src/server",
    "PORT=4100 bun run start",
    "cd src && HOST=a PORT=4100 bun --watch server.ts",
    `PORT=4100; export PORT && ${server}`,
    "PORT=4100 bun src/commands/dev.ts",
  ]) {
    expect(scriptProblems({ dev }).join(","), dev).toMatch(
      /Take HOST= and PORT= out of the script dev/u,
    );
  }
  const dev = "bun src/commands/dev.ts";
  expect(
    scriptProblems({
      dev,
      start: "true; export PORT=4100 && bun src/server.ts",
    }).join(","),
  ).toMatch(/Take HOST= and PORT= out of the script start/u);
  expect(
    scriptProblems({ dev, start: "bun scripts/a.ts  &&  bun src/server.ts" }),
  ).toStrictEqual([]);
  expect(
    scriptProblems({
      dev,
      start:
        "bun scripts/tool.ts export all && MODE=a bun first.ts && bun src/server.ts",
    }),
  ).toStrictEqual([]);
  expect(
    scriptProblems({
      dev,
      start: "export NODE_ENV=${NODE_ENV:-development} && bun src/server.ts",
    }).join(","),
  ).toMatch(/Export nothing in the script start/u);
});

const usualPort = (value: string) => `PORT: serverEnv.PORT.prefault(${value})`;

test("two APIs in one project have two usual ports", () => {
  expect.hasAssertions();
  const wrong = (email: string, api = "", more = {}) => {
    const cwd = tree({
      ...project(),
      "apps/api/src/env.ts": `export const env = readEnv(z.object({ ...serverEnv, ${api} }));\n`,
      "apps/email/package.json": JSON.stringify({
        name: "email",
        dependencies: { hono: "4.0.0" },
      }),
      "apps/email/src/env.ts": `export const env = readEnv(z.object({ ...serverEnv, ${email} }));\n`,
      ...more,
    });
    return run(cwd, "sameProblems").filter((problem) =>
      problem.includes("cannot run together"),
    );
  };
  for (const other of [
    "4100",
    "EMAIL_PORT",
    "4000 + 100",
    "4000 as const",
    "0",
  ]) {
    expect(wrong(usualPort(other)), other).toStrictEqual([]);
  }
  expect(wrong(usualPort("0"), usualPort("0"))).toStrictEqual([]);
  for (const equal of [
    "4_000",
    '"4000"',
    "'04000'",
    "\n  4000,\n",
    "4000 // usual\n",
    "4000 /* usual */",
  ]) {
    expect(wrong(usualPort(equal))).toHaveLength(1);
  }
  expect(wrong("").join(",")).toMatch(
    /^apps\/email\/src\/env\.ts: apps\/api\/src\/env\.ts has the port 4000 too.*prefault\(4100\)\.$/u,
  );
  expect(wrong(usualPort("4100"), usualPort("4100")).join(",")).toMatch(
    /has the port 4100 too.*prefault\(4000\)\.$/u,
  );
  const many = tree({
    ...project(),
    ...Object.fromEntries(
      ["zeta", "mail", "beta", "api"].map((name) => [
        `apps/${name}/package.json`,
        JSON.stringify({ name, dependencies: { hono: "4.0.0" } }),
      ]),
    ),
  });
  const sorted = run(many, "sameProblems")
    .filter((problem) => problem.includes("cannot run together"))
    .map((problem) => problem.split(" ").slice(0, 2).join(" "));
  expect(sorted).toStrictEqual(
    ["beta", "mail", "zeta"].map(
      (name) => `apps/${name}/src/env.ts: apps/api/src/env.ts`,
    ),
  );
  const three = wrong("", "", {
    "apps/jobs/package.json": JSON.stringify({
      name: "jobs",
      dependencies: { hono: "4.0.0" },
    }),
    "apps/jobs/src/env.ts": "",
  });
  expect(
    three.map(
      (problem) => /prefault\((?<port>\d+)\)/u.exec(problem)?.groups?.port,
    ),
  ).toStrictEqual(["4100", "4200"]);
});

const startWithSettings = (files: Readonly<Record<string, string>>) => {
  const cwd = tree({
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/settings-file.ts"),
      "utf8",
    ),
    "run.ts":
      'import { loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); console.log("started");',
    ...files,
  });
  return spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  });
};

test("a missing settings file is fine, and one that cannot be read stops the start", () => {
  expect.hasAssertions();
  expect(startWithSettings({}).stdout.trim()).toBe("started");
  const broken = startWithSettings({ ".env/a-folder": "" });
  expect(broken.status).toBe(1);
  expect(broken.stderr).toMatch(/EISDIR/u);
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

const byName = (commands: readonly unknown[] = []) =>
  commands.toSorted((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));

const indexCommand = (
  createIndexes: string,
  indexes: readonly unknown[],
  { $db = "app", ...options }: { $db?: string; maxTimeMS?: number } = {},
) => ({ createIndexes, indexes, ...options, $db });

test("the shared collection sends each index unchanged through the real driver, and checks what it reads", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(
      ["collection", "log", "stored-record-error"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(
          path.join(import.meta.dirname, `../src/shared/${name}.ts`),
          "utf8",
        ),
      ]),
    ),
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
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    timeout: 20_000,
  });
  const result = JSON.parse(
    /^RESULT(?<result>.*)$/mu.exec(stdout)?.groups?.result ?? "{}",
  );
  const unique = {
    key: { name: 1, _id: -1 },
    name: "own_name",
    unique: true,
    partialFilterExpression: { name: { $type: "string" } },
  };
  expect(
    { ...result, all: byName(result.all), limited: byName(result.limited) },
    stderr,
  ).toStrictEqual({
    before: [],
    all: byName([
      indexCommand("people", [
        { ...unique, background: true },
        { key: { at: 1 }, name: "at_1", background: false },
      ]),
      indexCommand("refused", [
        { key: { a: 1 }, name: "a_1", background: true },
      ]),
    ]),
    limited: byName([
      indexCommand(
        "chosen",
        [{ key: { at: 1 }, name: "at_1", expireAfterSeconds: 0 }],
        { maxTimeMS: 5 },
      ),
      indexCommand("chosen", [{ key: { name: 1 }, name: "name_1" }], {
        maxTimeMS: 5,
      }),
    ]),
    handedIn: [
      indexCommand("people", [{ key: { at: 1 }, name: "at_1" }], {
        $db: "other",
      }),
    ],
    empty: [],
    read: [{ name: "ann" }],
    asked: {
      find: "people",
      filter: { a: 1 },
      projection: { name: 1 },
      limit: 3,
      maxTimeMS: 7,
      $db: "app",
    },
    kept: Array.from({ length: 7 }, () => ({ name: 1 })),
    named: { name: { $slice: 1 } },
    error: {
      name: "StoredRecordError",
      message: "A stored record in people has a wrong field",
      id: 7,
      fields: ["_id", "name"],
    },
    changed: [{ _id: "a", name: "ann" }, { _id: "a", name: "ann" }, null],
    old: [null, []],
    paged: [
      ["a0 a1", [1, "x"]],
      ["a0 a1 a4", null],
      ["a0 a1 a4", null],
      ["a4", null],
      ["a0 a1 a4", null],
      ["", null],
      ["a0 a1 a4", null],
      ["a0 a1", null],
      ["", null],
    ],
    broken: null,
    other: "offline",
  });
  expect((stdout + stderr).split("MongoDB index build failed")).toHaveLength(3);
  expect(stdout + stderr).not.toMatch(/"name":[56]/u);
  const told = (stdout + stderr)
    .split("\n")
    .filter((line) => line.includes("stored record has a wrong field"));
  expect(told).toHaveLength(16);
  expect(told[0]).toMatch(
    /"collection":"people","id":"7","fields":"name","count":2/u,
  );
});

test("walking through the pages of a list gives each good record once and in order, and ends", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(
      ["collection", "log", "stored-record-error"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(
          path.join(import.meta.dirname, `../src/shared/${name}.ts`),
          "utf8",
        ),
      ]),
    ),
    "mongo.ts": MONGO,
    "lib/database.ts": `
      import { client } from "#/mongo.ts";
      export const QUERY_LIMIT = {};
      export const appDatabase = () => client.db("app");`,
    "run.ts": `
      import { z } from "zod";
      import { defineCollection } from "#/lib/collection.ts";
      import { client, commands, walked } from "#/mongo.ts";
      const seed = { now: 7 };
      const upTo = (most) => { seed.now = (seed.now * 48_271) % 2_147_483_647; return seed.now % (most + 1); };
      const inMemory = { collection: () => ({ find: ({ after }, { skip, limit }) => ({ toArray: async () => { seen.reads += 1; return walked.slice(after + 1).slice(skip, skip + limit); } }) }) };
      const [quick, driven] = [inMemory, client.db("app")].map((database) => defineCollection("walked", z.object({ _id: z.number(), name: z.string() }), { indexes: [], database: () => database }));
      const cursor = z.object({ _id: z.number(), order: z.number() }).transform(({ _id }) => _id);
      const poor = [{ name: "old" }, { name: "broken", order: "bad" }, { name: 5, order: "bad" }];
      const rich = [{ name: "good", order: 1 }, { name: "good", order: 1 }, { name: 5, order: 1 }];
      const wrong = [];
      const seen = { longer: 0, shorter: 0, reads: 0, most: 0 };
      const limits = [1, 2, 3, 25, 150];
      const store = (records) => walked.splice(0, walked.length, ...records.map((record, _id) => ({ _id, ...record })));
      const walk = async (list, limit) => {
        const ids = [];
        const place = { after: -1, pages: 0 };
        while (place.after !== undefined && place.pages <= walked.length) {
          seen.reads = 0;
          const options = { limit, cursor, skip: 2 };
          const { records, next } = await list.findPage({ after: place.after }, options);
          ids.push(...records.map(({ _id }) => _id));
          seen.most = Math.max(seen.most, seen.reads);
          if (records.length > limit) seen.longer += 1;
          if (records.length < limit && next !== undefined) seen.shorter += 1;
          place.after = next;
          place.pages += 1;
        }
        const isGood = (id) => typeof walked[id].order === "number";
        const expected = walked.filter(({ _id, name }) => typeof name === "string" && isGood(_id)).map(({ _id }) => _id);
        const inOrder = ids.every((id, at) => at === 0 || id > ids[at - 1]);
        if (!inOrder || place.after !== undefined || String(ids) !== String(expected)) wrong.push({ size: walked.length, limit, ids: ids.length, pages: place.pages });
      };
      for (let round = 0; round < 300; round += 1) {
        const limit = limits[round % 5];
        const run = () => Array.from({ length: [0, upTo(3), 95 + upTo(10), upTo(limit + 300)][upTo(3)] }, () => poor[upTo(2)]);
        const good = () => Array.from({ length: 1 + upTo(4) }, () => rich[upTo(2)]);
        const tail = Array.from({ length: [0, upTo(5), 100 + upTo(300)][upTo(2)] }, () => poor[upTo(2)]);
        store([...Array.from({ length: 1 + upTo(5) }, () => [...run(), ...good()]).flat(), ...tail]);
        await walk(quick, limit);
      }
      const gap = (length) => Array.from({ length }, () => poor[0]);
      const sized = [0, 1, 2, 98, 99, 100, 101, 200, 201, 301, 503, 1000].map((size) => [...gap(size), rich[0], rich[1]]);
      for (const records of [...sized, [...gap(150), rich[0], ...gap(150), rich[1], rich[0], ...gap(250), rich[0]]]) {
        store(records);
        for (const limit of limits) await walk(driven, limit);
      }
      const more = commands.filter((command) => "getMore" in command).length;
      console.log("RESULT" + JSON.stringify({ wrong, longer: seen.longer, most: seen.most, more, shorter: seen.shorter > 0 }));
      process.exit(0);`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    timeout: 20_000,
    maxBuffer: 2 ** 26,
  });
  expect(
    JSON.parse(/^RESULT(?<result>.*)$/mu.exec(stdout)?.groups?.result ?? "{}"),
    stderr.slice(-2000),
  ).toStrictEqual({ wrong: [], longer: 0, most: 9, more: 107, shorter: true });
});

test("the shared collection refuses a wrong page size, reads on after a small batch, and accepts a strict shape", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(
      ["collection", "log", "stored-record-error"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(
          path.join(import.meta.dirname, `../src/shared/${name}.ts`),
          "utf8",
        ),
      ]),
    ),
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
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    timeout: 20_000,
  });
  const record = {
    name: "StoredRecordError",
    message: "A stored record in walked has a wrong field",
  };
  expect(
    JSON.parse(/^RESULT(?<result>.*)$/mu.exec(stdout)?.groups?.result ?? "{}"),
    stderr,
  ).toStrictEqual({
    refused: Array.from({ length: 8 }, () => "RangeError"),
    sent: 0,
    batches: Array.from({ length: 4 }, () => ["a0 a1 a2 a3", 3]),
    later: Array.from({ length: 2 }, () => ["a1", 1]),
    mixed: [
      ["1", 1],
      ["5", null],
      ["1 5", null],
      ["1 3", 3],
      ["101", null],
    ],
    logged: {
      records: 0,
      next: null,
      first: [
        ["0", 2],
        ["3", 1],
      ],
      lines: [["0", 250]],
    },
    grouped: { rows: [{ name: "ann" }], lines: [["7", 2]] },
    strict: {
      one: { name: "a2" },
      many: 8,
      page: { records: [{ name: "a0" }, { name: "a1" }], next: 1 },
    },
    extra: { ...record, id: 0, fields: [""] },
    bad: { ...record, id: 8, fields: ["name"] },
    loose: { _id: 2, name: "a2" },
    own: { _id: 2, name: "a2" },
  });
});

test("a database opens at the start, works again after a failed first connection, and closes", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "lib/mongo.ts": readFileSync(
      path.join(import.meta.dirname, "../src/shared/mongo.ts"),
      "utf8",
    ),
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
        for (const name of ["made.up", "made.up", "made-up"]) {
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
  symlinkSync(
    path.join(import.meta.dirname, "../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
    timeout: 20_000,
  });
  const { set, limits, ...result } = JSON.parse(
    /^RESULT(?<result>.*)$/mu.exec(stdout)?.groups?.result ?? "{}",
  );
  const closed =
    "The database is not open: openDatabase() was not called yet, or close() was";
  const dot = "Database names cannot contain the character '.'";
  const wrong = "The address of a MongoDB database is missing or wrong";
  const option =
    "The address or the settings of a MongoDB database have an unknown option";
  const messages = [
    wrong,
    wrong,
    option,
    wrong,
    wrong,
    wrong,
    wrong,
    wrong,
    option,
    option,
    wrong,
    wrong,
    wrong,
  ];
  expect(result, stderr).toStrictEqual({
    early: closed,
    addresses: [...messages.map((message) => [message, true]), "opened"],
    optionals: [...messages, "made"],
    names: [
      ["open", dot],
      ["open", dot],
      ["query", "made-up"],
      ["query", dot],
      ["query", dot],
      ["query", "made-up"],
    ],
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
  });
  expect(set).toStrictEqual({ ...limits, appName: "made-up" });
});
