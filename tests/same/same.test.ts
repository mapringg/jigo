import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "../tree.ts";

const SAME = path.join(import.meta.dirname, "../../src/same/same.ts");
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
  expect(read(".gitignore").split("\n")).toStrictEqual(
    expect.arrayContaining([".env*", "!.env.example", "*.local.toml", "*.pem"]),
  );
  expect(existsSync(path.join(cwd, ".codex"))).toBe(false);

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
  const shared = path.join(import.meta.dirname, "../../src/shared");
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
    path.join(import.meta.dirname, "../../node_modules"),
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
  const shared = path.join(import.meta.dirname, "../../src/shared");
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
    path.join(import.meta.dirname, "../../node_modules"),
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
  const shared = path.join(import.meta.dirname, "../../src/shared");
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
    path.join(import.meta.dirname, "../../node_modules"),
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
    const { parseJson, safeParseJson, stringifyJson } = await import(${JSON.stringify(path.join(import.meta.dirname, "../../src/shared/json.ts"))});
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

test("the shared logger hides what may quote customer data, and never throws", () => {
  expect.hasAssertions();
  const code = `
    const { extendLog, log } = await import(${JSON.stringify(path.join(import.meta.dirname, "../../src/shared/log.ts"))});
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

function runInstalled(
  cwd: string,
  manifest: Readonly<Record<string, string>>,
  name: string,
): string[] {
  const home = tree({ "package.json": JSON.stringify(manifest) });
  cpSync(path.join(import.meta.dirname, "../../src"), path.join(home, "src"), {
    recursive: true,
  });
  const code = `console.log(JSON.stringify(await (await import(${JSON.stringify(path.join(home, "src/same/same.ts"))})).${name}()));`;
  const { stdout } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  return JSON.parse(stdout);
}

const lockOf = (version: string) =>
  `"@mapringg/jigo": ["@mapringg/jigo@${version}", ""]`;

test("the workflows of jigo have the commit of the installed version, and no other line changes", () => {
  expect.hasAssertions();
  const before = "b".repeat(40);
  const gitHead = "a".repeat(40);
  const workflow = (pin: string) =>
    `jobs:\n  check:\n    uses: mapringg/jigo/.github/workflows/check.yml@${pin}\n    with:\n      runner: small\n  other:\n    uses: someone/else/.github/workflows/check.yml@${before} # v1.0.0\n`;
  const ci = ".github/workflows/ci.yml";
  const cwd = tree({
    ...project(),
    "bun.lock": lockOf("4.6.0"),
    [ci]: workflow(`${before} # v4.5.0`),
  });
  const now = () => readFileSync(path.join(cwd, ci), "utf8");
  const problemsWith = (manifest: Readonly<Record<string, string>>) =>
    runInstalled(cwd, manifest, "sameProblems").filter((problem) =>
      problem.startsWith(ci),
    );
  const installed = { version: "4.6.0", gitHead };
  expect(problemsWith({ version: "4.6.0" })).toStrictEqual([]);
  expect(problemsWith({ version: "4.5.0", gitHead })).toStrictEqual([]);
  expect(problemsWith(installed)).toStrictEqual([
    `${ci}: Run bun run fix. It names the workflow of the installed jigo.`,
  ]);
  runInstalled(cwd, installed, "repairSame");
  expect(now()).toBe(workflow(`${gitHead} # v4.6.0`));
  expect(problemsWith(installed)).toStrictEqual([]);
  for (const pin of ["main", "team/next", `${before} # ours`, `${before}  `]) {
    writeFileSync(path.join(cwd, ci), workflow(pin));
    runInstalled(cwd, installed, "repairSame");
    expect(now()).toBe(workflow(`${gitHead} # v4.6.0`));
  }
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
  symlinkSync(outside, path.join(other, ".vscode"));
  run(other, "repairSame");
  expect(readdirSync(outside)).toStrictEqual(["t3.json"]);
  expect(same(other, ".vscode").join(",")).toMatch(/Replace this link/u);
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
      path.join(import.meta.dirname, "../../src/shared/server-env.ts"),
      "utf8",
    ),
    "run.ts": `
      import { z } from "zod";
      import { readEnv, serverEnv } from "#/lib/server-env.ts";
      console.log(JSON.stringify(readEnv(z.object({ ...serverEnv, KEY: z.string().min(8).refine((key) => !key.includes("bad"), { error: ({ input }) => "not " + input }), PLACE: z.string().refine((place) => new URL(place)).optional() }))));`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../../node_modules"),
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

test("the shared collection reads only what its schema allows, writes no stored value to the log, and gives every page", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    ...Object.fromEntries(
      ["collection", "log", "stored-record-error"].map((name) => [
        `lib/${name}.ts`,
        readFileSync(
          path.join(import.meta.dirname, `../../src/shared/${name}.ts`),
          "utf8",
        ),
      ]),
    ),
    "lib/database.ts": `
      export const QUERY_LIMIT = { maxTimeMS: 7 };
      export const asked = [];
      const rows = [{ _id: 0, name: "a0" }, { _id: 1, name: "a1" }, { _id: 2, name: ["planted"] }, { _id: 3, name: "a3" }];
      const found = (where, options) => { asked.push(options); return rows.filter(({ _id }) => _id > (where.after ?? -1)); };
      export const appDatabase = () => ({ collection: () => ({
        findOne: async (where, options) => found(where, options)[0] ?? null,
        find: (where, options) => ({ toArray: async () => found(where, options).slice(0, options.limit) }),
      }) });`,
    "run.ts": `
      import { z } from "zod";
      import { defineCollection, nullIfBroken } from "#/lib/collection.ts";
      import { asked } from "#/lib/database.ts";
      const people = defineCollection("people", z.object({ _id: z.number(), name: z.string() }), { indexes: [] });
      const names = people.only(z.object({ name: z.string() }));
      const only = [await names.findOne({}, { projection: { secret: 1 } }), asked.pop()];
      const error = await people.findOne({ after: 1 }).catch(({ name, fields }) => [name, fields]);
      const hidden = await nullIfBroken(people.findOne({ after: 1 }));
      const pages = [];
      let after;
      do {
        const { records, next } = await people.findPage({ after }, { limit: 2, cursor: z.object({ _id: z.number() }).transform(({ _id }) => _id) });
        pages.push(records.map(({ name }) => name));
        after = next;
      } while (after !== undefined && pages.length < 9);
      console.log("RESULT" + JSON.stringify({ only, error, hidden, pages }));`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], {
    cwd,
    encoding: "utf8",
  });
  const { result = "{}" } =
    /^RESULT(?<result>.*)$/mu.exec(stdout)?.groups ?? {};
  expect(JSON.parse(result), stderr).toStrictEqual({
    only: [{ name: "a0" }, { maxTimeMS: 7, projection: { name: 1 } }],
    error: ["StoredRecordError", ["name"]],
    hidden: null,
    pages: [["a0", "a1"], ["a3"]],
  });
  expect(stderr).toMatch(/stored record has a wrong field/u);
  expect(stdout + stderr).not.toMatch(/planted/u);
});

test("a server can forget the proxies that its shell or its settings file names", () => {
  expect.hasAssertions();
  const cwd = tree({
    ".env": "HTTPS_PROXY=http://proxy.example\nKEPT=yes\n",
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(
      path.join(import.meta.dirname, "../../src/shared/settings-file.ts"),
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

test("the shared settings file is read by a server that asks for it, but never in a test or a made-up run", () => {
  expect.hasAssertions();
  const cwd = tree({
    ".env": "FROM_FILE=yes\nGIVEN=file\n",
    "bunfig.toml": "env = false\n",
    "settings-file.ts": readFileSync(
      path.join(import.meta.dirname, "../../src/shared/settings-file.ts"),
      "utf8",
    ),
    "run.ts":
      'import { loadSettingsFile } from "./settings-file.ts"; loadSettingsFile(); console.log(process.env.FROM_FILE, process.env.GIVEN);',
  });
  const read = (NODE_ENV: string, more = {}) =>
    spawnSync("bun", ["run.ts"], {
      cwd,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        GIVEN: "shell",
        NODE_ENV,
        ...more,
      },
    }).stdout.trim();
  expect(read("production")).toBe("yes shell");
  expect(read("test")).toBe("undefined shell");
  expect(read("production", { JIGO_RUN: "1" })).toBe("undefined shell");
});

test("a database is the one that the settings name, and a wrong address is refused without its password", () => {
  expect.hasAssertions();
  const cwd = tree({
    "mongo.ts": readFileSync(
      path.join(import.meta.dirname, "../../src/shared/mongo.ts"),
      "utf8",
    ),
    "run.ts": `
      import { defineDatabase } from "./mongo.ts";
      const limits = { connectTimeoutMS: 9, serverSelectionTimeoutMS: 9, socketTimeoutMS: 9, waitQueueTimeoutMS: 9 };
      const use = async (url, name) => {
        try {
          const { database, close } = defineDatabase({ url: () => url, name, ...limits }).open();
          const { databaseName } = database();
          await close();
          return databaseName;
        } catch (error) { return Bun.inspect(error); }
      };
      console.log(JSON.stringify([await use("mongodb://127.0.0.1:9/shared_test", () => "anna_test"), await use("mongodb://127.0.0.1:9/shared_test"), await use("mongodb://ann:planted@h:x/db"), await use("mongodb://ann:planted@h/?planted=1")]));`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const { stdout } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8" });
  expect(JSON.parse(stdout)).toStrictEqual([
    "anna_test",
    "shared_test",
    expect.stringMatching(/address of a MongoDB database is missing or wrong/u),
    expect.stringMatching(/have an unknown option/u),
  ]);
  expect(stdout).not.toMatch(/planted/u);
});
