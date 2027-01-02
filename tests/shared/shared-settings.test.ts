import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "../tree.ts";
import { run } from "./run-shared.ts";

const JIGO = path.join(import.meta.dirname, "../..");

test("the shared start check refuses a change from another website, and leaves /api and own doors to their door", async () => {
  expect.hasAssertions();
  const { result } = await run(`
    import { refuseOtherSites } from "#/lib/start-guards.ts";
    const { server } = refuseOtherSites({ haveOwnDoor: ["/mcp", "/oauth/*", "/hooks/*/in", "/a b", "/100%25", "/a%2561"] }).options;
    const ask = async (path, headers, method = "POST", handlerType = "router") => {
      const request = new Request("http://inner:3000" + path, { method, headers: { host: "shop.test", ...headers } });
      const answer = await server({ request, pathname: new URL(request.url).pathname, handlerType, next: () => "passed" });
      return answer === "passed" ? answer : answer.status;
    };
    const other = { "sec-fetch-site": "cross-site", origin: "https://evil.test" };
    console.log("RESULT " + JSON.stringify([
      await ask("/signin", { "sec-fetch-site": "same-origin" }),
      await ask("/signin", { origin: "https://shop.test" }),
      await ask("/signin", { origin: "https://shop.test", "x-forwarded-host": "evil.test, www.shop.test" }),
      await ask("/signin", { origin: "https://www.shop.test", "x-forwarded-host": "evil.test, www.shop.test" }),
      await ask("/signin", { origin: "https://www.shop.test", "x-forwarded-host": "www.shop.test, node.test" }),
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
      await ask("/a%20b", other),
      await ask("/hooks/7/in", other),
      await ask("/hooks//in", other),
      await ask("/hooks/7/edit", other),
      await ask("/mcp//", other),
      await ask("/MCP", other),
      await ask("/api//notes", other),
      await ask("/100%25", other),
      await ask("/aa", other),
      await ask("/a%61", other),
    ]));`);
  expect(result).toStrictEqual([
    "passed",
    "passed",
    403,
    "passed",
    "passed",
    403,
    403,
    403,
    403,
    "passed",
    403,
    "passed",
    "passed",
    "passed",
    "passed",
    403,
    "passed",
    403,
    "passed",
    "passed",
    403,
    403,
    "passed",
    403,
    403,
    "passed",
    403,
    403,
  ]);
});

test("the shared adapter tells the browser only what a page needs of a failed request, and the ID that the log has", async () => {
  expect.hasAssertions();
  const { result } = await run(`
    import { RequestError } from "#/lib/request-error.ts";
    import { hideErrorDetails } from "#/lib/start-guards.ts";
    const sent = (error) => hideErrorDetails.toSerializable(error);
    const shown = (error) => {
      const { name, message, stack, cause, ...others } = hideErrorDetails.fromSerializable(JSON.parse(JSON.stringify(sent(error))));
      return { name, message, ...others };
    };
    const failure = () => new Error("connect 10.0.0.7:5432 failed", { cause: "secret" });
    const refusal = () => new RequestError({ status: 502, code: "upstream_error", mayRepeat: true, answer: "none", reason: "secret", details: { secret: 1 }, requestId: "secret" });
    console.log("RESULT " + JSON.stringify({
      tests: [failure(), refusal(), { message: "a" }].map((value) => hideErrorDetails.test(value)),
      sent: [failure(), refusal()].map(sent),
      shown: [failure(), Object.assign(failure(), { digest: "3f2a-91c" }), Object.assign(refusal(), { digest: "3f2a-91c" })].map(shown),
      refused: ["connect 10.0.0.7:5432 failed", "", "a".repeat(65), 7, { a: 1 }].map((digest) => "digest" in sent(Object.assign(failure(), { digest }))),
    }));`);
  const plain = {
    name: "Error",
    message: "The server failed. Its log says why.",
  };
  const request = {
    status: 502,
    code: "upstream_error",
    mayRepeat: true,
    answer: "none",
  };
  expect(result).toStrictEqual({
    tests: [true, true, false],
    sent: [{ request: null }, { request }],
    shown: [
      plain,
      { ...plain, digest: "3f2a-91c" },
      {
        name: "RequestError",
        message: "The API refused the request",
        isSafeToLog: true,
        ...request,
        digest: "3f2a-91c",
      },
    ],
    refused: [false, false, false, false, false],
  });
});

test("the shared head names each kind of icon, and loads fonts early", async () => {
  expect.hasAssertions();
  const {
    result: { meta, links },
  } = await run(`
    import { rootHead } from "#/lib/root-head.ts";
    console.log("RESULT " + JSON.stringify(rootHead({ title: "Shop", styles: "/a.css", icons: ["/favicon.ico", "/icon.svg", "/apple-touch-icon.png"], fonts: ["/a.woff2"], meta: [{ name: "robots", content: "noindex" }], links: [{ rel: "manifest", href: "/m.json" }] })));`);
  const names = meta.map(
    (each: Record<string, string>) => each.charSet ?? each.title ?? each.name,
  );
  expect(names).toStrictEqual(["utf-8", "viewport", "Shop", "robots"]);
  const shown = links.map(({ rel, href, type }: Record<string, string>) => [
    rel,
    href,
    type,
  ]);
  expect(shown).toStrictEqual([
    ["stylesheet", "/a.css", undefined],
    ["icon", "/favicon.ico", undefined],
    ["icon", "/icon.svg", "image/svg+xml"],
    ["apple-touch-icon", "/apple-touch-icon.png", undefined],
    ["preload", "/a.woff2", "font/woff2"],
    ["manifest", "/m.json", undefined],
  ]);
  expect(links[4].crossOrigin).toBe("anonymous");
});

function same(cwd: string, name: string) {
  const code = `const same = await import(${JSON.stringify(path.join(JIGO, "src/same/same.ts"))}); console.log(JSON.stringify((await same.${name}()) ?? []));`;
  const { stdout, stderr, status } = spawnSync("bun", ["-e", code], {
    cwd,
    encoding: "utf8",
  });
  expect(status, stderr).toBe(0);
  const problems: string[] = JSON.parse(stdout);
  return problems.filter((problem) => problem.includes("tsconfig.json"));
}

const uses = (name: string) =>
  JSON.stringify({ name: "x", dependencies: { [name]: "1.0.0" } });
const base = (kind: string) => `@mapringg/jigo/tsconfig.${kind}.json`;
const json = JSON.stringify;
const ROOT = json({ extends: "@mapringg/jigo/tsconfig.json" });

function lostIn(compilerOptions: object, exclude?: string[]) {
  const cwd = tree({
    "package.json": '{ "name": "shop" }',
    "tsconfig.json": ROOT,
    "apps/web/package.json": uses("@tanstack/react-start"),
    "apps/web/tsconfig.json": json({
      extends: base("web"),
      compilerOptions,
      exclude,
    }),
  });
  return same(cwd, "sameProblems").map(
    (problem) => /Delete (?<names>.+?)\./u.exec(problem)?.groups?.names,
  );
}

test("each tsconfig.json only extends the one of its kind, and fix writes a missing one", async () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "name": "shop" }',
    "apps/api/package.json": uses("hono"),
    "apps/api/tsconfig.json": json({
      extends: base("api"),
      compilerOptions: {
        jsxImportSource: "hono/jsx",
        types: ["bun-types", "bun-types/vitest", "./own.d.ts"],
      },
      exclude: ["src/own.d.ts"],
    }),
    "apps/web/package.json": uses("@tanstack/react-start"),
    "apps/web/tsconfig.json": json({
      extends: "@mapringg/jigo/tsconfig.json",
      compilerOptions: { lib: ["es2024"], types: ["vite/client"] },
      include: ["src"],
    }),
    "apps/phone/package.json": uses("expo"),
    "apps/site/package.json": uses("astro"),
    "apps/site/tsconfig.json": json({
      extends: ["astro/tsconfigs/strict", base("marketing")],
    }),
    "apps/shop/package.json": uses("hono"),
    "apps/shop/tsconfig.json": json({
      extends: base("api"),
      compilerOptions: { types: null },
    }),
    "packages/ui/package.json": "{}",
    "packages/ui/tsconfig.json": "{ extends: 1 }",
  });
  expect(same(cwd, "sameProblems")).toStrictEqual([
    "tsconfig.json: Run bun run fix. It writes this file.",
    "apps/shop/tsconfig.json: Add bun-types, bun-types/vitest to types. A list here replaces the one of the file that it extends.",
    `apps/web/tsconfig.json: Write "extends": "${base("web")}", as in every project.`,
    "apps/web/tsconfig.json: Delete include, lib. The file that it extends decides this for every project.",
    "apps/web/tsconfig.json: Add node to types. A list here replaces the one of the file that it extends.",
    "apps/phone/tsconfig.json: Run bun run fix. It writes this file.",
    "packages/ui/tsconfig.json: Write valid JSON.",
  ]);
  const web = readFileSync(path.join(cwd, "apps/web/tsconfig.json"), "utf8");
  same(cwd, "repairSame");
  expect(
    JSON.parse(
      readFileSync(path.join(cwd, "apps/phone/tsconfig.json"), "utf8"),
    ),
  ).toStrictEqual({ extends: base("mobile") });
  expect(
    JSON.parse(readFileSync(path.join(cwd, "tsconfig.json"), "utf8")),
  ).toStrictEqual(JSON.parse(ROOT));
  expect(readFileSync(path.join(cwd, "apps/web/tsconfig.json"), "utf8")).toBe(
    web,
  );
});

const GENERATED = [".expo/types/**/*.ts", "expo-env.d.ts"];

function afterExpoStarts(text: string, typedRoutes: boolean) {
  const found = JSON.parse(text);
  const include: string[] | undefined = found.include;
  if (!typedRoutes) {
    return {
      ...found,
      ...(include && {
        include: include.filter((each) => !GENERATED.includes(each)),
      }),
    };
  }
  const own = include ?? ["**/*.ts", "**/*.tsx"];
  const missing = GENERATED.filter((each) => !own.includes(each));
  return { ...found, include: [...own, ...missing] };
}

test("starting a phone app changes nothing in its tsconfig.json, as Expo 59 writes it", () => {
  expect.hasAssertions();
  const cases = [
    { settings: { expo: { experiments: { typedRoutes: true } } }, isOn: true },
    { settings: { experiments: { typedRoutes: true } }, isOn: true },
    {
      settings: { expo: { experiments: { typedRoutes: false } } },
      isOn: false,
    },
    { settings: { expo: {} }, isOn: false },
  ];
  for (const { settings, isOn } of cases) {
    const own = { extends: base("mobile"), exclude: ["src/a.ts"] };
    for (const config of [undefined, own, { ...own, include: ["src"] }]) {
      const cwd = tree({
        "package.json": '{ "name": "shop" }',
        "tsconfig.json": ROOT,
        "apps/phone/package.json": uses("expo"),
        "apps/phone/app.json": json(settings),
        ...(config && { "apps/phone/tsconfig.json": json(config) }),
      });
      const file = path.join(cwd, "apps/phone/tsconfig.json");
      const isOwn = config !== undefined && "include" in config;
      expect(same(cwd, "sameProblems")).toHaveLength(
        isOn || config === undefined || isOwn ? 1 : 0,
      );
      same(cwd, "repairSame");
      expect(same(cwd, "sameProblems")).toStrictEqual(
        isOwn && !isOn
          ? [
              "apps/phone/tsconfig.json: Delete include. The file that it extends decides this for every project.",
            ]
          : [],
      );
      const text = readFileSync(file, "utf8");
      expect(afterExpoStarts(text, isOn)).toStrictEqual(JSON.parse(text));
      expect(JSON.parse(text).exclude).toStrictEqual(config?.exclude);
    }
  }
});

test("the root tsconfig.json leaves no script out", () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "name": "shop" }',
    "tsconfig.json": json({ ...JSON.parse(ROOT), exclude: ["scripts"] }),
  });
  expect(same(cwd, "sameProblems")).toStrictEqual([
    "tsconfig.json: Delete exclude. The file that it extends decides this for every project.",
  ]);
});

test("a tsconfig.json cannot switch a check off, or leave the code out", () => {
  expect.hasAssertions();
  expect(
    lostIn({
      noUnusedLocals: false,
      allowUnreachableCode: true,
    }),
  ).toStrictEqual(["noUnusedLocals, allowUnreachableCode"]);
  for (const all of [
    "${configDir}/src",
    "./src/**",
    "src/**/*",
    "src/**/*.ts",
    "**/*",
    "e2e/",
    ".",
    "${configDir}",
    "src/**/*.*",
    "src/?*",
    "a/../src",
    "**/*.test.ts",
  ]) {
    expect(lostIn({}, [all]), all).toStrictEqual(["exclude"]);
  }
  expect(
    lostIn({ customConditions: ["own"] }, [
      "src/old",
      "${configDir}/src/own.d.ts",
      "dist",
    ]),
  ).toStrictEqual([]);
});

test("the app listens on PORT, on 3000 without one, and never on a port that nobody chose", async () => {
  expect.hasAssertions();
  const code = `
    import { webConfig } from "#/lib/web-config.ts";
    const ports = [undefined, "", " ", "4100", "abc", "4100x", "1e3", "0", "65536"].map((text) => {
      if (text === undefined) delete process.env.PORT; else process.env.PORT = text;
      try { return webConfig().server.port; } catch (error) { return error.message; }
    });
    console.log("RESULT " + JSON.stringify(ports));`;
  await expect(run(code)).resolves.toMatchObject({
    result: [
      3000,
      3000,
      3000,
      4100,
      ...Array.from(
        { length: 5 },
        () => "PORT must be a whole number from 1 to 65535",
      ),
    ],
  });
});

test("the TypeScript files of jigo take in the files of the app that extends them", async () => {
  expect.hasAssertions();
  const cwd = tree({
    "apps/web/tsconfig.json": JSON.stringify({
      extends: path.join(JIGO, "config/tsconfig.web.json"),
      compilerOptions: { types: [] },
    }),
    "apps/web/src/a.ts": "export const a = 1;\n",
    "apps/web/e2e/b.ts": "export const b = document.title;\n",
    "apps/web/vite.config.ts": "export default {};\n",
    "apps/web/other/c.ts": "export const c = 1;\n",
  });
  const { stdout } = spawnSync(
    path.join(JIGO, "node_modules/.bin/tsc"),
    ["-p", "apps/web", "--listFilesOnly"],
    { cwd, encoding: "utf8" },
  );
  const home = realpathSync(cwd);
  const files = stdout
    .split("\n")
    .filter((file) => file.startsWith(home))
    .map((file) => file.slice(home.length + 1));
  expect(files.toSorted()).toStrictEqual([
    "apps/web/e2e/b.ts",
    "apps/web/src/a.ts",
    "apps/web/vite.config.ts",
  ]);
});

test("a shared file that only vite.config.ts imports is written too, with what it needs", async () => {
  expect.hasAssertions();
  const cwd = tree({
    "package.json": '{ "name": "shop" }',
    "tsconfig.json": ROOT,
    "apps/line/package.json": uses("@tanstack/react-router"),
    "apps/web/package.json": uses("@tanstack/react-start"),
    "apps/web/vite.config.ts":
      'import { webConfig } from "#/lib/web-config.ts";\nexport default webConfig();\n',
    "apps/line/vite.config.ts":
      'import { liffConfig } from "#/lib/liff-config.ts";\nexport default liffConfig();\n',
  });
  same(cwd, "repairSame");
  expect(
    readdirSync(path.join(cwd, "apps/line/src/lib")).toSorted(),
  ).toStrictEqual([
    "liff-config.ts",
    "never-kept.ts",
    "react-scan.ts",
    "safe-headers.ts",
  ]);
  expect(
    readdirSync(path.join(cwd, "apps/web/src/lib")).toSorted(),
  ).toStrictEqual([
    "react-scan.ts",
    "safe-headers.ts",
    "web-config.ts",
    "web-port.ts",
  ]);
});
