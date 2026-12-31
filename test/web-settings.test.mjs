import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { tree } from "./tree.mjs";

const JIGO = join(import.meta.dirname, "..");
const SHARED = join(JIGO, "src/shared");
const shared = () => Object.fromEntries(readdirSync(SHARED).filter((name) => name.endsWith(".ts")).map((name) => [`lib/${name}`, readFileSync(join(SHARED, name), "utf8")]));

function run(t, code) {
  const cwd = tree(t, { "package.json": '{ "imports": { "#/*": "./*" } }', ...shared(), "run.ts": code });
  symlinkSync(join(JIGO, "node_modules"), join(cwd, "node_modules"));
  const { stdout, stderr } = spawnSync("bun", ["run.ts"], { cwd, encoding: "utf8" });
  const line = stdout.split("\n").find((each) => each.startsWith("RESULT "));
  assert.ok(line, stderr + stdout);
  return JSON.parse(line.slice("RESULT ".length));
}

test("the shared start check refuses a change from another website, and leaves /api and own doors to their door", (t) => {
  const result = run(t, `
    import { refuseOtherSites } from "#/lib/start-guards.ts";
    const { server } = refuseOtherSites({ haveOwnDoor: ["/mcp", "/oauth/*"] }).options;
    const ask = async (path, headers, method = "POST", handlerType = "router") => {
      const answer = await server({ request: new Request("http://inner:3000" + path, { method, headers: { host: "shop.test", ...headers } }), handlerType, next: () => "passed" });
      return answer === "passed" ? answer : answer.status;
    };
    const other = { "sec-fetch-site": "cross-site", origin: "https://evil.test" };
    console.log("RESULT " + JSON.stringify([
      await ask("/signin", { "sec-fetch-site": "same-origin" }),
      await ask("/signin", { origin: "https://shop.test" }),
      await ask("/signin", { origin: "https://shop.test", "x-forwarded-host": "evil.test, www.shop.test" }),
      await ask("/signin", { origin: "https://www.shop.test", "x-forwarded-host": "evil.test, www.shop.test" }),
      await ask("/signin", { "sec-fetch-site": "same-site" }),
      await ask("/signin", other),
      await ask("/signin", {}),
      await ask("/apiary", other),
      await ask("/notes", other, "GET"),
      await ask("/_serverFn/1", other, "GET", "serverFn"),
      await ask("/_serverFn/1", { "sec-fetch-site": "same-origin" }, "GET", "serverFn"),
      await ask("/api/notes", other),
      await ask("/mcp", {}),
      await ask("/oauth/token", {}),
      await ask("/mcp/other", {}),
      await ask("/mcp/", other),
      await ask("/", other),
    ]));`);
  assert.deepEqual(result, ["passed", "passed", 403, "passed", 403, 403, 403, 403, "passed", 403, "passed", "passed", "passed", "passed", 403, "passed", 403]);
});

test("the shared adapter tells the browser only the status and the code of a refusal", (t) => {
  const result = run(t, `
    import { RequestError } from "#/lib/request-error.ts";
    import { hideErrorDetails } from "#/lib/start-guards.ts";
    const error = new Error("connect 10.0.0.7:5432 failed");
    const { status, code, reason } = hideErrorDetails.fromSerializable(hideErrorDetails.toSerializable(new RequestError({ status: 409, code: "taken", reason: "secret" })));
    console.log("RESULT " + JSON.stringify([{ status, code, reason }, hideErrorDetails.test(error), hideErrorDetails.test({ message: "a" }), hideErrorDetails.toSerializable(error), hideErrorDetails.fromSerializable(null).message]));`);
  assert.deepEqual(result, [{ status: 409, code: "taken" }, true, false, null, "The server failed. Its log says why."]);
});

test("the shared head names each kind of icon, and loads fonts early", (t) => {
  const { meta, links } = run(t, `
    import { rootHead } from "#/lib/root-head.ts";
    console.log("RESULT " + JSON.stringify(rootHead({ title: "Shop", styles: "/a.css", icons: ["/favicon.ico", "/icon.svg", "/apple-touch-icon.png"], fonts: ["/a.woff2"], meta: [{ name: "robots", content: "noindex" }], links: [{ rel: "manifest", href: "/m.json" }] })));`);
  assert.deepEqual(meta.map((each) => each.charSet ?? each.title ?? each.name), ["utf-8", "viewport", "Shop", "robots"]);
  assert.deepEqual(links.map(({ rel, href, type }) => [rel, href, type]), [
    ["stylesheet", "/a.css", undefined],
    ["icon", "/favicon.ico", undefined],
    ["icon", "/icon.svg", "image/svg+xml"],
    ["apple-touch-icon", "/apple-touch-icon.png", undefined],
    ["preload", "/a.woff2", "font/woff2"],
    ["manifest", "/m.json", undefined],
  ]);
  assert.equal(links[4].crossOrigin, "anonymous");
});

function same(cwd, name) {
  const code = `const same = await import(${JSON.stringify(join(JIGO, "src/same.ts"))}); console.log(JSON.stringify((await same.${name}()) ?? []));`;
  const { stdout, stderr, status } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout).filter((problem) => problem.includes("tsconfig.json"));
}

const uses = (name) => JSON.stringify({ name: "x", dependencies: { [name]: "1.0.0" } });

test("each tsconfig.json only extends the one of its kind, and fix writes a missing one", (t) => {
  const base = (kind) => `@mapringg/jigo/tsconfig.${kind}.json`;
  const json = JSON.stringify;
  const cwd = tree(t, {
    "package.json": '{ "name": "shop" }',
    "apps/api/package.json": uses("hono"),
    "apps/api/tsconfig.json": json({ extends: base("api"), compilerOptions: { jsxImportSource: "hono/jsx", types: ["bun-types", "bun-types/vitest", "./own.d.ts"] }, exclude: ["src/own.d.ts"] }),
    "apps/web/package.json": uses("@tanstack/react-start"),
    "apps/web/tsconfig.json": json({ extends: "@mapringg/jigo/tsconfig.json", compilerOptions: { lib: ["es2024"], types: ["vite/client"] }, include: ["src"] }),
    "apps/phone/package.json": uses("expo"),
    "apps/site/package.json": uses("astro"),
    "apps/site/tsconfig.json": json({ extends: ["astro/tsconfigs/strict", base("website")] }),
    "packages/ui/package.json": "{}",
    "packages/ui/tsconfig.json": "{ extends: 1 }",
  });
  assert.deepEqual(same(cwd, "sameProblems"), [
    "apps/phone/tsconfig.json: Run bun run fix. It writes this file.",
    `apps/web/tsconfig.json: Write "extends": "${base("web")}", as in every project.`,
    "apps/web/tsconfig.json: Delete include, lib. The file that it extends decides this for every project.",
    "apps/web/tsconfig.json: Add node to types. A list here replaces the one of the file that it extends.",
    "packages/ui/tsconfig.json: Write valid JSON.",
  ]);
  const web = readFileSync(join(cwd, "apps/web/tsconfig.json"), "utf8");
  same(cwd, "repairSame");
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, "apps/phone/tsconfig.json"), "utf8")), { extends: base("mobile") });
  assert.equal(readFileSync(join(cwd, "apps/web/tsconfig.json"), "utf8"), web);
});

test("a tsconfig.json cannot switch a check off, or leave the code out", (t) => {
  const file = (compilerOptions, exclude) => JSON.stringify({ extends: "@mapringg/jigo/tsconfig.web.json", compilerOptions, exclude });
  const problems = (text) => {
    const cwd = tree(t, { "package.json": '{ "name": "shop" }', "apps/web/package.json": uses("@tanstack/react-start"), "apps/web/tsconfig.json": text });
    return same(cwd, "sameProblems").map((problem) => /Delete (.+?)\./u.exec(problem)?.[1]);
  };
  assert.deepEqual(problems(file({ noUnusedLocals: false, allowUnreachableCode: true, types: "none" })), ["noUnusedLocals, allowUnreachableCode, types"]);
  for (const all of ["${configDir}/src", "./src/**", "src/**/*", "src/**/*.ts", "**/*", "e2e/", ".", "${configDir}", "src/**/*.*", "src/?*", "a/../src", "**/*.test.ts"]) {
    assert.deepEqual(problems(file({}, [all])), ["exclude"], all);
  }
  assert.deepEqual(problems(file({ customConditions: ["own"] }, ["src/old", "${configDir}/src/own.d.ts", "dist"])), []);
});

test("the app listens on PORT, on 3000 without one, and never on a port that nobody chose", (t) => {
  const code = `
    import { webConfig } from "#/lib/web-config.ts";
    const ports = [undefined, "", " ", "4100", "abc", "0", "65536"].map((text) => {
      if (text === undefined) delete process.env.PORT; else process.env.PORT = text;
      try { return webConfig().server.port; } catch (error) { return error.message; }
    });
    console.log("RESULT " + JSON.stringify(ports));`;
  assert.deepEqual(run(t, code), [3000, 3000, 3000, 4100, ...Array.from({ length: 3 }, () => "PORT must be a whole number from 1 to 65535")]);
});

test("the TypeScript files of jigo take in the files of the app that extends them", (t) => {
  const cwd = tree(t, {
    "apps/web/tsconfig.json": JSON.stringify({ extends: join(JIGO, "tsconfig.web.json"), compilerOptions: { types: [] } }),
    "apps/web/src/a.ts": "export const a = 1;\n",
    "apps/web/e2e/b.ts": "export const b = document.title;\n",
    "apps/web/vite.config.ts": "export default {};\n",
    "apps/web/other/c.ts": "export const c = 1;\n",
  });
  const { stdout } = spawnSync(join(JIGO, "node_modules/.bin/tsc"), ["-p", "apps/web", "--listFilesOnly"], { cwd, encoding: "utf8" });
  const files = stdout.split("\n").filter((file) => file.startsWith(cwd)).map((file) => file.slice(cwd.length + 1));
  assert.deepEqual(files.toSorted(), ["apps/web/e2e/b.ts", "apps/web/src/a.ts", "apps/web/vite.config.ts"]);
});

test("a shared file that only vite.config.ts imports is written too, with what it needs", (t) => {
  const cwd = tree(t, {
    "package.json": '{ "name": "shop" }',
    "apps/line/package.json": uses("@tanstack/react-router"),
    "apps/web/package.json": uses("@tanstack/react-start"),
    "apps/web/vite.config.ts": 'import { webConfig } from "#/lib/web-config.ts";\nexport default webConfig();\n',
    "apps/line/vite.config.ts": 'import { liffConfig } from "#/lib/liff-config.ts";\nexport default liffConfig();\n',
  });
  same(cwd, "repairSame");
  assert.deepEqual(readdirSync(join(cwd, "apps/line/src/lib")).toSorted(), ["liff-config.ts", "react-scan.ts"]);
  assert.deepEqual(readdirSync(join(cwd, "apps/web/src/lib")).toSorted(), ["react-scan.ts", "web-config.ts"]);
});
