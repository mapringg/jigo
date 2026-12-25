import { deepEqual } from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { appTestProblems } from "../core/app-tests.mjs";
import { initRepo } from "./git.mjs";
import { tree as folder } from "./tree.mjs";

function tree(t, files) {
  const root = folder(t, files);
  initRepo(root);
  return root;
}

const SKILL = ".claude/skills/verify-shop";
const RUN = "E2E_TELEMETRY_DISABLED=1 e2e run";
const ROOT_RUN = "pnpm -r --workspace-concurrency=1 --no-bail --if-present";
const json = (value) => JSON.stringify(value);
const EXPLORE = "E2E_TELEMETRY_DISABLED=1 e2e explore";
const REPORT = "E2E_TELEMETRY_DISABLED=1 e2e run --video on";
const scripts = {
  e2e: RUN,
  "e2e:changed": `${RUN} --changed-since origin/develop`,
  "e2e:explore": EXPLORE,
  "e2e:report": REPORT,
};
const rootScripts = Object.fromEntries(
  ["e2e", "e2e:changed", "e2e:report"].map((name) => [name, `${ROOT_RUN} ${name}`]),
);
const uiApp = (dependencies, extra = {}) => json({ dependencies, scripts, ...extra });
const flow = (...pages) => `# Flow\n\nText.\n\n## Pages\n\n${pages.join("\n")}\n\n## Sub-features\n`;
const page = (name) => `- \`${name}\``;

const E2E = `import { expect } from "e2e";\n\nimport { test } from "#e2e/shop.fixture.ts";\n\ntest("works", { tags: ["shop"] }, async ({ screen }) => {\n  await expect(screen).toBeVisible();\n});\n`;
const API = `import { describe, expect, test as base, vi } from "vitest";\n\nconst test = base.extend("time", { auto: true }, () => {\n  vi.useFakeTimers();\n});\n\ndescribe("orders", () => {\n  test.for([[1], [2]])("saves %s", async ([id], { signal }) => {\n    expect(await save(id, signal)).toBe({ skip: 10 });\n  });\n});\n`;
const CONFIG = `import { htmlReporter } from "@e2e-dev/html-reporter";
import { web } from "@e2e-dev/web";
import { explorers } from "@mapringg/jigo/e2e/explorers";
import { defineConfig } from "e2e";

import { areas } from "#e2e/areas.fixture.ts";

const config = defineConfig({
  projectId: "shop",
  tests: ["e2e/*.test.ts"],
  targets: [{ name: "web", engine: web() }],
  agents: explorers({ context: "This is a shop." }),
  filters: [areas],
  retries: 0,
  workers: 1,
  cache: "off",
  reporters: ["list", htmlReporter()],
});

export default config;
`;

const AREAS =
  'import { changedAreas } from "@mapringg/jigo/e2e/areas";\n\nexport const areas = changedAreas({ "apps/web/": ["shop"] });\n';
const AREAS_HELP =
  'Export const areas = changedAreas({ ... }), with changedAreas imported from "@mapringg/jigo/e2e/areas".';

const layout = (app) => ({
  [`apps/${app}/e2e.config.ts`]: CONFIG,
  [`apps/${app}/e2e/areas.fixture.ts`]: AREAS,
});

const SHOP = {
  "package.json": json({ scripts: rootScripts }),
  [`${SKILL}/SKILL.md`]: "[notes](references/e2e.md)\n",
  [`${SKILL}/references/e2e.md`]: "Notes.\n",
  [`${SKILL}/features/index.md`]: "# Map\n",
  [`${SKILL}/features/web/cart.md`]: flow(page("/"), page("/orders/[id]")),
  [`${SKILL}/features/web/cart/step.md`]: "Step.\n",
  [`${SKILL}/features/web/pay.md`]: flow("- None."),
  [`${SKILL}/features/line/home.md`]: flow(page("home"), page("booked")),
  [`${SKILL}/features/site/website.md`]: flow(page("/"), page("/404"), page("/blog/[slug]")),
  "apps/web/package.json": uiApp({ next: "16" }),
  "apps/web/src/app/(shop)/page.tsx": "",
  "apps/web/src/app/(shop)/orders/[id]/page.tsx": "",
  "apps/web/src/app/layout.tsx": "",
  "apps/web/src/lib/pattern.ts": "export const ok = /x/.test('x'); export const it = (it) => it.name; it({});\n",
  "apps/web/e2e/cart.test.ts": E2E,
  "apps/web/e2e/pay.test.ts": E2E,
  "apps/web/e2e/shop.fixture.ts":
    'import { test as base } from "@e2e-dev/web";\n\nexport const test = base.extend({});\n',
  ...layout("web"),
  "apps/line/package.json": uiApp({ react: "19" }, { devDependencies: { vite: "8" } }),
  "apps/line/src/lib/navigation.ts": 'export type Page = { at: "home" } | { at: "booked"; id: string };\n',
  "apps/line/e2e/home.test.ts": E2E,
  ...layout("line"),
  "apps/site/package.json": uiApp({ astro: "6" }),
  "apps/site/src/pages/index.astro": "",
  "apps/site/src/pages/404.astro": "",
  "apps/site/src/pages/_part.astro": "",
  "apps/site/src/pages/blog/[slug].astro": "",
  "apps/site/e2e/website.test.ts": E2E,
  ...layout("site"),
  "apps/api/package.json": json({ dependencies: { hono: "5" } }),
  "apps/api/src/app.ts":
    'export const app = factory.createApp().get("/health", factory.defineHandler((c) => c.text("ok", 200))).route("/api/orders", orders);\n',
  "apps/api/src/factory.ts": 'import { createFactory } from "hono/factory";\nexport const factory = createFactory();\n',
  "apps/api/src/features/orders/routes.ts": 'export const orders = factory.createApp().get("/", (c) => c.json([]));\n',
  "apps/api/src/features/orders/routes.test.ts": API,
  "apps/api/src/features/stock/db.ts": "export const stock = 1;\n",
  "apps/api/src/features/orders/routes.fixture.ts":
    'import { test as base, vi } from "vitest";\n\nexport const test = base.extend({});\nexport const outside = () => vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response());\nexport const configure = () => vi.stubEnv("PAY_URL", "http://pay.test");\n',
};

const without = (...names) => Object.fromEntries(Object.entries(SHOP).filter(([name]) => !names.includes(name)));
const problems = (t, changes = {}, base = SHOP) => appTestProblems(tree(t, { ...base, ...changes }));
const api = (body, imports = "") =>
  `import { expect, test, vi } from "vitest";\n${imports}test("kept", () => {\n  expect(1).toBe(1);\n});\n${body}\n`;
const ORDERS = "apps/api/src/features/orders/routes.test.ts";
const VITEST_ONLY = "Import test and vi from vitest, or from a *.fixture.ts outside e2e/.";
const GONE =
  "Delete this test file; prove the behavior in apps/<app>/e2e/<flow>.test.ts or in an API area's routes.test.ts or tools.test.ts.";

test("a repo with both kinds of test in their places passes", (t) => {
  deepEqual(problems(t), []);
});

test("a repo without an app keeps its own tests", (t) => {
  deepEqual(appTestProblems(tree(t, { "package.json": "{}", "test/a.test.mjs": "test.skip('a')" })), []);
});

test("a test file anywhere else fails, whatever its name", (t) => {
  const strays = [
    ".claude/skills/verify-shop/scripts/proxy.test.mjs",
    "apps/api/e2e/parity.test.ts",
    "apps/web/__tests__/cart.ts",
    "apps/web/e2e/deep/cart.test.ts",
    "apps/web/src/features/cart/cart.spec.tsx",
    "apps/web/src/features/cart/cart.test-d.ts",
    "packages/ui/src/button_test.go",
    "scripts/test_deploy.py",
  ];
  deepEqual(problems(t, Object.fromEntries(strays.map((name) => [name, ""]))), [
    ...strays.map((name) => `${name}: ${GONE}`),
    "apps/web/e2e/deep/cart.test.ts: Keep e2e/ flat, with only <flow>.test.ts and <name>.fixture.ts files; move or rename this.",
  ]);
  deepEqual(problems(t, { "apps/api/src/features/orders/service.test.ts": "" }), [
    "apps/api/src/features/orders/service.test.ts: Move the cases that matter into apps/api/src/features/orders/routes.test.ts, then delete this file.",
  ]);
});

test("a file that registers a test fails, whatever its name", (t) => {
  const vitest = 'import { it as check } from "vitest";\n';
  const cases = [
    ["a.eval.ts", 'import { test } from "vitest";\ntest("a", () => run());', "no other file holds tests"],
    [
      "a.fixture.ts",
      'import { test as base } from "vitest";\nbase.extend({})("a", () => run());',
      "a helper may only call test.extend",
    ],
    [
      "a.test-utils.ts",
      'import { describe } from "vitest";\ndescribe.each([1])("a", () => run());',
      "a helper may only call test.extend",
    ],
    ["b.ts", 'const again = check;\nagain("a", () => run());', "no other file holds tests"],
    ["c.ts", 'import * as v from "vitest";\nv.test("a", () => run());', "no other file holds tests"],
    ["d.ts", 'it("a", () => run());', "no other file holds tests"],
  ];
  for (const [name, code, reason] of cases) {
    const file = `apps/api/src/lib/${name}`;
    const line = name === "d.ts" ? 1 : name === "b.ts" ? 3 : 2;
    deepEqual(problems(t, { [file]: name === "b.ts" ? vitest + code : code }), [
      `${file}:${line}: Move this test into an E2E, routes.test.ts or tools.test.ts file; ${reason}.`,
    ]);
  }
});

test("a test cannot hide behind another name, a function or a late import", (t) => {
  const file = "apps/api/src/lib/a.fixture.ts";
  const start = 'import { test } from "vitest";\n';
  const early = (source) =>
    `Import ${source} with an import statement at the top of the file, so jigo sees every test that uses it.`;
  const found = (code) => problems(t, { [file]: start + code });
  deepEqual(found("export const check = test.extend({});"), [
    `${file}:2: Export it as test instead of check, so jigo sees every use of it.`,
  ]);
  deepEqual(found("export default test;"), [
    `${file}:2: Export it as test instead of default, so jigo sees every use of it.`,
  ]);
  deepEqual(found("register(test);"), [`${file}:2: Call test directly instead of passing it on.`]);
  deepEqual(found("export const kit = { test };"), [`${file}:2: Call test directly instead of passing it on.`]);
  deepEqual(found('const { it } = await import("vitest");'), [
    `${file}:2: Import the test runner with an import statement at the top of the file.`,
  ]);
  for (const code of [
    'const kit = await import("./b.fixture.ts"); kit.',
    'const { test } = await import("./b.fixture.ts"); ',
  ])
    deepEqual(problems(t, { "apps/api/src/lib/a.eval.ts": `${code}test("a", () => run());` }), [
      "apps/api/src/lib/a.eval.ts:1: Move this test into an E2E, routes.test.ts or tools.test.ts file; no other file holds tests.",
      `apps/api/src/lib/a.eval.ts:1: ${early("./b.fixture.ts")}`,
    ]);
  const cart = "apps/web/e2e/cart.test.ts";
  const other = "../../api/src/features/orders/routes.fixture.ts";
  for (const code of [
    `const { test: check } = await import("${other}"); check("a", () => run());`,
    `const { row, ...rest } = await import("${other}");`,
    `const { [name]: row } = await import("${other}");`,
    `const kit = await import("${other}");`,
    `import("${other}").then((kit) => run(kit));`,
    `const { test: check } = require("${other}");`,
    `const { test: check } = module.require("${other}");`,
    `const load = createRequire(import.meta.url); const { test: check } = load("${other}");`,
    `import { createRequire as make } from "node:module"; const require = make(import.meta.url); const { test: check } = require("${other}");`,
    `const { test: check } = createRequire(import.meta.url)("${other}");`,
    `const { createRequire: make } = require("node:module"); const load = make(__filename); const { test: check } = load("${other}");`,
    `const load = require; const { test: check } = load("${other}");`,
    `const { default: { test: check } } = await import("${other}");`,
    `const { row = test.concurrent } = await import("${other}");`,
    `let check; ({ test: check } = await import("${other}"));`,
  ])
    deepEqual(problems(t, { [cart]: `${E2E}${code}\n` }).slice(0, 1), [`${cart}:8: ${early(other)}`], code);
  for (const source of ["./b.fixture.ts?fresh", "./b.fixture.ts#case"])
    deepEqual(problems(t, { "apps/api/src/lib/a.ts": `const { test: check } = await import("${source}");` }), [
      `apps/api/src/lib/a.ts:1: ${early(source)}`,
    ]);
  for (const load of ["import(path)", "require(path)"])
    deepEqual(problems(t, { [file]: `export const load = (path) => ${load};` }), [
      `${file}:1: Write the path as plain text in an import statement at the top of the file.`,
    ]);
  for (const owner of ["module", "module!"])
    deepEqual(problems(t, { [file]: `export const load = (module, path) => ${owner}.require(path);` }), []);
  deepEqual(found("expect(test.name).toBeDefined();"), []);
  deepEqual(
    found('import * as v from "vitest"; const go = full ? v.test : undefined; go?.each([])("a", () => run());'),
    [`${file}:2: Call v.test directly instead of passing it on.`],
  );
  deepEqual(problems(t, { [cart]: `${E2E}const { row } = await import(name);\n` }), [
    `${cart}:8: Write the path as plain text in an import statement at the top of the file.`,
  ]);
  deepEqual(problems(t, { "apps/web/src/lib/a.ts": `export const { test } = await import("${other}");` }), [
    `apps/web/src/lib/a.ts:1: ${early(other)}`,
  ]);
  for (const code of [
    'const { row } = await import("./b.test-utils.ts");\nrun(row);',
    'const { row, vip: other } = await import("./b.fixture.ts");\nrun(row, other);',
    "const { row } = await import(name);\nrun(row);",
    "enum it {\n  each = 1,\n}\nrun(it.each);",
    'let row;\n({ row } = await import("./b.fixture.ts"));',
    'namespace it {\n  export function each(word: string) {\n    return word;\n  }\n}\nrun(it.each("a"));',
  ])
    deepEqual(problems(t, { "apps/api/src/lib/a.ts": code }), []);
  deepEqual(problems(t, { "apps/api/src/lib/a.cts": 'import it = require("./iterator");\nit.each(rows, visit);' }), []);
  deepEqual(found('import { fc } from "@fast-check/vitest/worker";'), [`${file}:2: ${VITEST_ONLY}`]);
  deepEqual(found("export const inline = import.meta.vitest;"), [
    `${file}:2: Remove import.meta.vitest; source files never hold tests.`,
  ]);
  deepEqual(found('export { it as check } from "vitest";'), [
    `${file}:2: Export it as test instead of check, so jigo sees every use of it.`,
  ]);
  deepEqual(found('export * from "vitest";'), [
    `${file}:2: Export test by name instead of exporting everything from the test runner.`,
  ]);
  deepEqual(problems(t, { "apps/web/e2e/shop.fixture.ts": 'export { test } from "vitest";' }), [
    "apps/web/e2e/shop.fixture.ts:1: Import test from e2e, or from a *.fixture.ts in this e2e/ folder.",
  ]);
  deepEqual(found('export const late = () => { const check = test.extend({}); check("a", () => run()); };'), [
    `${file}:2: Move this test into an E2E, routes.test.ts or tools.test.ts file; a helper may only call test.extend.`,
    `${file}:2: Register the test at the top level of the file or in a describe block, not in a function.`,
  ]);
  const extend = "Call test.extend at the top level, as export const test = base.extend({ ... }).";
  deepEqual(found("export const forRole = (role) => test.extend({ role });"), [`${file}:2: ${extend}`]);
  deepEqual(found('import { spyOn } from "@vitest/spy";'), [`${file}:2: ${VITEST_ONLY}`]);
  deepEqual(problems(t, { "apps/api/src/lib/kit.ts": start }), [
    "apps/api/src/lib/kit.ts:1: Rename this file to <name>.fixture.ts; only tests and fixtures import vitest.",
  ]);
  const kit = (name, code) => problems(t, { [name]: code });
  const src = "apps/api/src/lib/kit.ts";
  for (const code of ['export { test } from "./orders.fixture.ts";', 'export * from "./orders.fixture.ts";'])
    deepEqual(kit(src, code), [
      `${src}:1: Rename this file to <name>.fixture.ts; only tests and fixtures import ./orders.fixture.ts.`,
    ]);
  deepEqual(kit(src, 'import { spyOn } from "@vitest/spy";'), [
    `${src}:1: Remove the import of @vitest/spy; test only with e2e and vitest.`,
  ]);
  deepEqual(
    kit(src, 'import { fc, test } from "@fast-check/vitest";\ntest.prop([fc.string()])("a", (text) => run(text));'),
    [
      `${src}:2: Move this test into an E2E, routes.test.ts or tools.test.ts file; no other file holds tests.`,
      `${src}:1: Remove the import of @fast-check/vitest; test only with e2e and vitest.`,
    ],
  );
  deepEqual(kit(src, 'import { vi } from "vitest";\nimport { spyOn } from "@vitest/spy";'), [
    `${src}:2: Remove the import of @vitest/spy; test only with e2e and vitest.`,
    `${src}:1: Rename this file to <name>.fixture.ts; only tests and fixtures import vitest.`,
  ]);
  deepEqual(kit(src, 'import { test } from "e2e";\nimport { vi } from "vitest";'), [
    `${src}:2: Rename this file to <name>.fixture.ts; only tests and fixtures import vitest.`,
    `${src}:1: Import test and vi from vitest, or from a *.fixture.ts outside e2e/.`,
  ]);
  deepEqual(kit("apps/web/src/lib/kit.ts", 'import { test } from "e2e";'), [
    "apps/web/src/lib/kit.ts:1: Move this file to apps/<app>/e2e/<name>.fixture.ts; only tests and fixtures there import e2e.",
  ]);
  const pay = "apps/web/e2e/pay.test.ts";
  deepEqual(problems(t, { [pay]: 'import { expect } from "e2e";\ntest("a", () => run());' }), [
    `${pay}:2: Import test from e2e, or from a *.fixture.ts in this e2e/ folder.`,
  ]);
  deepEqual(problems(t, { [pay]: E2E.replace("#e2e/shop.fixture.ts", "#/lib/shared.fixture.ts") }), [
    `${pay}:3: Import test from e2e, or from a *.fixture.ts in this e2e/ folder.`,
  ]);
  const aliased = 'import { test } from "@/features/orders/routes.fixture";\ntest("a", () => run());\n';
  deepEqual(problems(t, { [ORDERS]: aliased }), []);
  const conditional = [
    'if (process.env.FULL) test("a", () => run());',
    'export const register = () => test("a", () => run());',
  ];
  deepEqual(problems(t, { [ORDERS]: api(conditional.join("\n")) }), [
    `${ORDERS}:5: Register the test unconditionally; use test.each for a table.`,
    `${ORDERS}:6: Register the test at the top level of the file or in a describe block, not in a function.`,
  ]);
});

test("product code that only looks like a test passes", (t) => {
  deepEqual(
    problems(t, {
      "apps/web/src/features/ab-test/ab-test.ts": 'for (const test of [/a/]) if (test.test("a")) run();\n',
      "apps/web/src/lib/locales.ts":
        'import { it, vi } from "./messages.ts";\nexport const all = { it, vi: vi.save };\n',
      "apps/web/src/lib/queue.ts": "export const queue = { retries: 3 };\n",
      "apps/api/src/lib/options.ts":
        'export type Options = Parameters<typeof createApp>[0];\nexport const read = (options: Options) => options.get("timeout", 1000);\n',
      "apps/api/src/lib/store.ts":
        'export type Store = {\n  get(key: string, other: string): string\n}\nimport { Hono } from "hono"\nexport const load = (store: Store) => store.get("k", "v")\n',
      "apps/api/src/server.ts": 'process.on("SIGTERM", () => close());\n',
      "scripts/run-tests.sh": "",
      [ORDERS]: api('test("b", () => {\n  run({ retries: 3 });\n});'),
      "apps/web/e2e.config.ts": `import { config as loadEnv } from "dotenv";\n${CONFIG}`.replace(
        "const config",
        'const env = {};\nenv.name = "a";\ndotenv.config();\nloadEnv();\nconst config',
      ),
    }),
    [],
  );
});

test("each test file uses its own runner and holds a test", (t) => {
  deepEqual(problems(t, { [ORDERS]: "export {};\n" }), [`${ORDERS}: Add a test; this file registers none.`]);
  deepEqual(problems(t, { [ORDERS]: 'import test from "node:test";\ntest("a", () => run());' }), [
    `${ORDERS}:1: Import test and vi from vitest, or from a *.fixture.ts outside e2e/.`,
  ]);
  deepEqual(problems(t, { "apps/web/e2e/cart.test.ts": 'import { test } from "vitest";\ntest("a", () => run());' }), [
    "apps/web/e2e/cart.test.ts:1: Import test from e2e, or from a *.fixture.ts in this e2e/ folder.",
  ]);
  deepEqual(
    problems(t, {
      "apps/web/e2e/shop.fixture.ts": 'import { test as base } from "vitest";\nexport const test = base.extend({});',
      "apps/api/package.json": json({
        dependencies: { hono: "5" },
        devDependencies: { jest: "30", "redis-mock": "1" },
      }),
    }),
    [
      "apps/api/package.json: Remove jest; test only with e2e and vitest.",
      "apps/api/package.json: Remove redis-mock; test the real code with a real database.",
      "apps/web/e2e/shop.fixture.ts:1: Import test from e2e, or from a *.fixture.ts in this e2e/ folder.",
    ],
  );
  deepEqual(problems(t, { [ORDERS]: "test('a', () => {" }), [
    `${ORDERS}: Fix the syntax error; jigo cannot read this file.`,
  ]);
});

test("a skipped, focused or empty test fails in every form", (t) => {
  const rows = (name) =>
    `Write every row inside the table's own array, as test.${name}([{ given: 1, expected: 2 }]); jigo counts the rows there, and a variable, call, spread or condition can leave none.`;
  const always = (name) => `Delete .${name}; every test always runs.`;
  const cases = [
    ['test.skip("a", () => run());', always("skip")],
    ['test["only"]("a", () => run());', always("only")],
    ['test.each([1]).skip("a", () => run());', always("skip")],
    ['test.skipIf(slow)("a", () => run());', always("skipIf")],
    ['test("a", { fails: true }, () => run());', "Delete fails; every test always runs."],
    ['test("a", options, () => run());', "Write the options inline, so a skip cannot hide in them."],
    ['test("a", { ...options }, () => run());', "Write the options inline, so a skip cannot hide in them."],
    ['test("a", ({ skip }) => skip());', "Delete the skip; a test always runs."],
    ['test("a", ({ skip } = {}) => skip());', "Delete the skip; a test always runs."],
    ['test("a", (context) => context.skip());', "Delete the skip; a test always runs."],
    ['test("a", (context = {}) => context.skip());', "Delete the skip; a test always runs."],
    ['test.for([1])("a", (row, { skip }) => skip());', "Delete the skip; a test always runs."],
    ['test[mode]("a", () => run());', "Name the method directly, so a skip cannot hide in it."],
    ['test("a");', "Give the test an inline function; without one nothing runs."],
    ['test("a", { retry: 2 }, () => run());', "Delete retry; a test passes the first time or it fails."],
    ['test("a", { platforms: ["ios"] }, () => run());', "Delete platforms; every test always runs."],
    ["test.beforeEach(({ skip }) => skip());", "Delete the skip; a test always runs."],
    ['test("a", (all) => { const { skip } = all; skip(); });', "Delete the skip; a test always runs."],
    ['test("a", () => { if (!ready) return; run(); });', "Remove the early return; a test always runs to its end."],
    ['test.each([])("a", () => run());', rows("each")],
    ['test.for(full ? rows : [])("a", () => run());', rows("for")],
    ['const rows = [1]; test.each(rows)("a", () => run());', rows("each")],
    ['test.each([1].filter((n) => n > 1))("a", () => run());', rows("each")],
    ['test.for(makeCases())("a", () => run());', rows("for")],
    ['test.for([...[]])("a", () => run());', rows("for")],
    ['test.for([1, ...more])("a", () => run());', rows("for")],
    ['test.each([,])("a", () => run());', rows("each")],
    ['test.each()("a", () => run());', rows("each")],
    ['test.each`n\n${1}`("a", () => run());', rows("each")],
    [
      'import { describe } from "vitest"; describe.each(rows)("a", () => { test("b", () => run()); });',
      rows("each").replace("as test", "as describe"),
    ],
    ['test.each(rows).concurrent("a", () => run());', rows("each")],
    ['const table = test.each(rows); table("a", () => run());', rows("each")],
    ["const each = test.each;", rows("each")],
    ['test("a", () => { if (full) run(); });', "Take the body out of its if, so the test always checks something."],
    ['test("a", () => undefined);', "Write the test's body; an empty one proves nothing."],
    ['test("a", () => { test.skip(); run(); });', always("skip")],
    [
      'test("a", () => { if (!ready) return undefined; run(); });',
      "Remove the early return; a test always runs to its end.",
    ],
    ['test("a", () => ready && run());', "Take the body out of its if, so the test always checks something."],
    [
      'test("a", () => { return ready ? run() : undefined; });',
      "Take the body out of its if, so the test always checks something.",
    ],
    ["const { skip } = test;", "Call the runner's methods as test.<method>, so jigo sees every test."],
    ['test("a", () => {});', "Write the test's body; an empty one proves nothing."],
    ['xit("a", () => run());', "Write test or describe instead of xit, so it always runs."],
  ];
  for (const [code, message] of cases) deepEqual(problems(t, { [ORDERS]: api(code) }), [`${ORDERS}:5: ${message}`]);
  for (const table of ["each([1, two])", "for([[1, 2], [3, 4]])", "each<Row>([{ n: 1 }] as const)", "for([[]])"])
    deepEqual(problems(t, { [ORDERS]: api(`test.${table}("a", () => run());`) }), []);
  for (const code of [
    'const go = full ? test.concurrent : undefined; go?.each([1])("a", () => run());',
    'const go = full && test.concurrent; go.each([])("a", () => run());',
    'const kit = { fast: test.concurrent }; kit.fast.each([])("a", () => run());',
    'const kit = { fast: test.concurrent as typeof test }; kit.fast.each([])("a", () => run());',
    'const go = () => test.concurrent; go().each([])("a", () => run());',
  ])
    deepEqual(problems(t, { [ORDERS]: api(code) }), [
      `${ORDERS}:5: Call test.concurrent directly instead of passing it on.`,
    ]);
  deepEqual(
    problems(t, { [ORDERS]: api('import { require } from "./assert"; test("a", () => require(1 > 0, "a"));') }),
    [],
  );
  deepEqual(problems(t, { [ORDERS]: api('test.each([{ skip: 1 }])("a", ({ skip }) => run(skip));') }), []);
  deepEqual(
    problems(t, { [ORDERS]: api('test("a", async () => { if (!(await run())) throw new Error("down"); });') }),
    [],
  );
});

test("only the clock and the network can be faked", (t) => {
  const refuse = (name) =>
    `Remove ${name}; use the real code and database, and fake only an outside service, with MSW or vi.spyOn(globalThis, "fetch") in a *.fixture.ts.`;
  const cases = [
    ['vi.mock("#/features/orders/db.ts");', refuse("vi.mock")],
    ['vi.spyOn(orderStore, "read");', refuse("vi.spyOn")],
    ['vi.spyOn(globalThis, "fetch");', refuse("vi.spyOn")],
    ["export const fake = vi.fn();", refuse("vi.fn")],
    ['vi["mock"]("#/x.ts");', refuse("vi.mock")],
    ["vi[name]();", refuse("this call")],
    ['vi.useFakeTimers().spyOn(orderStore, "read");', refuse("vi.spyOn")],
    ['test("a", () => { const clock = vi; clock.spyOn(orderStore, "read"); });', refuse("vi.spyOn")],
    ['vi.stubEnv("A", "1");', refuse("vi.stubEnv")],
    ["const { fn } = vi;", "Call vi's methods as vi.<method>, so jigo sees which ones the test uses."],
    ["fakeAll(vi);", "Call vi directly instead of passing it on."],
  ];
  for (const [code, message] of cases) deepEqual(problems(t, { [ORDERS]: api(code) }), [`${ORDERS}:5: ${message}`]);
  const fixture = "apps/api/src/features/orders/routes.fixture.ts";
  deepEqual(problems(t, { [fixture]: 'import { vi } from "vitest";\nvi.spyOn(orderStore, "read");' }), [
    `${fixture}:2: ${refuse("vi.spyOn")}`,
  ]);
});

test("a test file over its limit says how to split it", (t) => {
  const pad = (text, lines) => text + "\n".repeat(lines - text.split("\n").length + 1);
  const cart = "apps/web/e2e/cart.test.ts";
  deepEqual(problems(t, { [cart]: pad(E2E, 200), [ORDERS]: pad(API, 300) }), []);
  deepEqual(problems(t, { [cart]: pad(E2E, 201), [ORDERS]: pad(API, 301) }), [
    `${ORDERS}: Move some routes into a second area, src/features/<area>-<part>/, with its own routes.ts and routes.test.ts, or join the cases into test.for tables when the area has one route; this file has 301 lines and the limit is 300.`,
    `${cart}: Split this flow in two, each with its own flow file and test; it has 201 lines and the limit is 200.`,
  ]);
});

test("each flow has one flow file and one test", (t) => {
  const pay = `${SKILL}/features/web/pay.md`;
  deepEqual(problems(t, {}, without("apps/web/e2e/pay.test.ts")), [
    `apps/web/e2e/pay.test.ts: Add the end-to-end test for ${pay}.`,
  ]);
  deepEqual(problems(t, { "apps/web/e2e/SignIn.test.ts": E2E }), [
    "apps/web/e2e/SignIn.test.ts: Rename the test and its flow file to the same kebab-case name.",
  ]);
  deepEqual(problems(t, {}, without(pay)), [
    "apps/web/e2e/pay.test.ts: Add its flow file, .claude/skills/verify-<name>/features/web/pay.md.",
  ]);
  deepEqual(
    problems(t, {
      ".claude/skills/verify-two/SKILL.md": "[notes](references/e2e.md)\n",
      ".claude/skills/verify-two/references/e2e.md": "",
      ".claude/skills/verify-two/features/web/pay.md": flow("- None."),
      [`${SKILL}/features/api/orders.md`]: flow("- None."),
    }),
    [
      `${SKILL}/features/api/orders.md: Move it to features/<app>/, where <app> is a folder in apps/ that has pages: line, site, web.`,
      `.claude/skills/verify-two/features/web/pay.md: Merge it into ${pay}; a flow has one flow file.`,
    ],
  );
});

test("each page is listed once, exactly as the code names it", (t) => {
  const pay = `${SKILL}/features/web/pay.md`;
  const found = (...items) => problems(t, { [pay]: flow(...items) });
  deepEqual(problems(t, { "apps/web/src/app/(shop)/sale/[...slug]/page.tsx": "" }), [
    "apps/web/src/app/(shop)/sale/[...slug]/page.tsx: List - `/sale/[...slug]` under ## Pages in one flow file in features/web/.",
  ]);
  deepEqual(found(page("/")), [
    `${pay}: Remove \`/\` from ## Pages; ${SKILL}/features/web/cart.md already lists it; write - None. if no page is left.`,
  ]);
  deepEqual(found(page("/gone")), [
    `${pay}:7: Remove \`/gone\`, and write - None. if no page is left; the app has no such page. It has \`/orders/[id]\`, \`/\`.`,
  ]);
  const routes = "apps/web/src/app";
  deepEqual(problems(t, { [`${routes}/_parts/page.tsx`]: "", [`${routes}/@modal/(.)orders/[id]/page.tsx`]: "" }), []);
  deepEqual(
    problems(t, {
      [pay]: flow(page("/")),
      [`${SKILL}/features/web/more.md`]: flow(page("/")),
      "apps/web/e2e/more.test.ts": E2E,
    }),
    ["more", "pay"].map(
      (name) =>
        `${SKILL}/features/web/${name}.md: Remove \`/\` from ## Pages; ${SKILL}/features/web/cart.md already lists it; write - None. if no page is left.`,
    ),
  );
  deepEqual(problems(t, { [pay]: flow(page("/gone")).replace("## Pages", "##  Pages") }).length, 1);
  deepEqual(found("- /orders"), [`${pay}:7: Write each page as - \`<page>\` on its own line, or only - None.`]);
  deepEqual(found(""), [`${pay}: List its pages under ## Pages, one per line as - \`<page>\`, or write - None.`]);
});

test("a page finder that finds nothing or cannot look fails", (t) => {
  const kind = (name, manifest) => problems(t, { [`apps/${name}/package.json`]: manifest }).at(0);
  const unread = (app) =>
    `apps/${app}: jigo could not find every page, so it did not compare them with the flow files; fix the lines above, then run jigo again.`;
  const [first] = problems(t, {}, without("apps/line/src/lib/navigation.ts"));
  deepEqual(
    first,
    'apps/line/src/lib/navigation.ts: Add it, because this app has one address. Export type Page as a union of { at: "<name>" } object types in kebab-case, one for each screen the app shows.',
  );
  deepEqual(problems(t, { "apps/line/src/lib/navigation.ts": "export type Page = { at: string };\n" }), [
    'apps/line/src/lib/navigation.ts: Export type Page as a union of { at: "<name>" } object types in kebab-case, one for each screen the app shows.',
    unread("line"),
  ]);
  deepEqual(
    kind("line", uiApp({ react: "19", vite: "8", wouter: "3" })),
    "apps/line/package.json: jigo cannot list the pages of an app that uses wouter yet; add a finder to jigo.",
  );
  deepEqual(
    kind("site", uiApp({ expo: "56" })),
    "apps/site/package.json: jigo cannot list the pages of an app that uses expo without expo-router yet; add a finder to jigo.",
  );
  deepEqual(
    kind("api", json({ dependencies: { fastify: "5" } })),
    "apps/api/package.json: jigo cannot tell what this app is, so it cannot find its pages or routes; depend on next, astro, expo, vite with react, or hono.",
  );
  deepEqual(problems(t, { "apps/web/app/page.tsx": "" }), [
    "apps/web/app/page.tsx: Move it into apps/web/src/app/, the only place jigo looks for pages.",
    unread("web"),
  ]);
  deepEqual(appTestProblems(tree(t, { "package.json": json({ devDependencies: { next: "16" } }) })), [
    "package.json: Move the next app from the root to apps/<name>/; jigo checks apps only there.",
  ]);
  const vite = json({ dependencies: { react: "19" }, devDependencies: { vite: "8" } });
  deepEqual(appTestProblems(tree(t, { "package.json": vite, "index.html": "", "src/main.test.ts": "" })), [
    "package.json: Move the vite app from the root to apps/<name>/; jigo checks apps only there.",
  ]);
  deepEqual(problems(t, { "services/api/package.json": json({ dependencies: { hono: "5" } }) }), [
    "services/api/package.json: Move the hono app from services/api to apps/<name>/; jigo checks apps only there.",
  ]);
  deepEqual(appTestProblems(tree(t, { "packages/api/package.json": json({ dependencies: { hono: "5" } }) })), [
    "packages/api/package.json: Move the hono app from packages/api to apps/<name>/; jigo checks apps only there.",
  ]);
  deepEqual(problems(t, { "apps/site/astro.config.ts": 'export default { srcDir: "./site" };' }), [
    "apps/site/astro.config.ts: Remove srcDir and injectRoute and keep every page in apps/site/src/pages/, so jigo finds it.",
    unread("site"),
  ]);
  deepEqual(problems(t, { "packages/admin/package.json": uiApp({ next: "16" }) }), [
    "packages/admin/package.json: Move the next app from packages/admin to apps/<name>/; jigo checks apps only there.",
  ]);
});

const SHIFTS = "apps/api/src/features/shifts";
const TOOL = `export const shiftTools = [
  defineTool({ name: "list_shifts", description: "Shifts", input: shiftsInput, run: async (who, input) => listShifts(who, input) }),
];
`;
const NO_TOOL = `${SHIFTS}/tools.ts: jigo found no MCP tool here; define one with a helper such as defineTool, with server.registerTool, or as an object with name, description and input (input: {} if it takes none), or move this code into service.ts and delete tools.ts and its test.`;

test("an API area may hold MCP tools with one test beside them", (t) => {
  const found = (changes) => problems(t, { [`${SHIFTS}/tools.test.ts`]: API, ...changes });
  for (const code of [
    TOOL,
    'export const tools = [{ name: "a", description: "A", inputSchema, outputSchema }];',
    'const rescue = defineMutation({ kind: "rescue", description: "A", input, stage });\nexport const tools = [rescue];',
    'const NAME = "a";\nexport const tools = [{ name: NAME, description: "A", input }];',
    "export const tools = [defineTool({ ...shared, run })];",
    "export const tools = defineTools({ list: { description, input, run } });",
    'export const tools = [defineTool({ name: "a", description: "A", run })];',
    'export const add = (server) => registerAppTool(server, "a", { description: "A" }, async () => run());',
    'export const add = (server: McpServer) => server.registerTool("a", { description: "A" }, async () => run());',
  ])
    deepEqual(found({ [`${SHIFTS}/tools.ts`]: code }), []);
  for (const code of [
    "export const total = (rows: Row[]) => rows.length;",
    'export const chat = { search: tool({ description: "A", inputSchema, execute }) };',
    'export const card = { name: "a", description: "A" };',
    'export const chat = tool({ name: "a", description: "A", inputSchema, execute });',
    'export const field = { name: "email", description: "Your email", input: "text" };',
    "",
  ])
    deepEqual(found({ [`${SHIFTS}/tools.ts`]: code }), [NO_TOOL]);
  deepEqual(found({ [`${SHIFTS}/tools.ts`]: "export const = ;" }), [
    `${SHIFTS}/tools.ts: Fix the syntax error; jigo cannot read this file.`,
  ]);
  deepEqual(found({}), [
    `${SHIFTS}/tools.test.ts: Delete it, or move it beside the tools.ts it tests; this folder has none.`,
  ]);
  deepEqual(problems(t, { [`${SHIFTS}/tools.ts`]: TOOL }), [
    `${SHIFTS}/tools.test.ts: Add the API test for ${SHIFTS}/tools.ts.`,
  ]);
});

test("a tools.test.ts follows the rules of a routes.test.ts", (t) => {
  const area = { [`${SHIFTS}/tools.ts`]: TOOL, [`${SHIFTS}/tools.test.ts`]: API };
  const long = API + "\n".repeat(301 - API.split("\n").length + 1);
  deepEqual(problems(t, { ...area, [`${SHIFTS}/tools.test.ts`]: long }), [
    `${SHIFTS}/tools.test.ts: Move some tools into a second area, src/features/<area>-<part>/, with its own tools.ts and tools.test.ts, or join the cases into test.for tables when the area has one tool; this file has 301 lines and the limit is 300.`,
  ]);
  deepEqual(problems(t, { ...area, [`${SHIFTS}/service.test.ts`]: "" }), [
    `${SHIFTS}/service.test.ts: Move the cases that matter into ${SHIFTS}/tools.test.ts, then delete this file.`,
  ]);
  const both = "apps/api/src/features/orders";
  deepEqual(problems(t, { [`${both}/tools.ts`]: TOOL, [`${both}/tools.test.ts`]: API, [`${both}/db.test.ts`]: "" }), [
    `${both}/db.test.ts: Move the cases that matter into ${both}/routes.test.ts or ${both}/tools.test.ts, then delete this file.`,
  ]);
  deepEqual(problems(t, { "apps/web/src/features/cart/tools.ts": "export const zoom = 1;" }), []);
});

test("each API area has one test, and routes cannot sit elsewhere", (t) => {
  deepEqual(problems(t, {}, without(ORDERS)), [
    `${ORDERS}: Add the API test for apps/api/src/features/orders/routes.ts.`,
  ]);
  deepEqual(problems(t, { "apps/api/src/features/stock/routes.test.ts": API }), [
    "apps/api/src/features/stock/routes.test.ts: Delete it, or move it beside the routes.ts it tests; this folder has none.",
  ]);
  deepEqual(problems(t, {}, without(ORDERS, "apps/api/src/features/orders/routes.ts")), [
    "apps/api: jigo found no routes in this API; put them in src/features/<area>/routes.ts.",
  ]);
  const moved = "Move these routes into src/features/<area>/routes.ts of the API app, with a routes.test.ts.";
  deepEqual(
    problems(t, {
      "apps/api/src/lib/late.ts": 'import { app } from "#/app.ts";\napp.get(path, handler);\n',
      "apps/api/src/lib/mcp.ts": 'export const mount = (app: Express) => {\n  app.post("/mcp", bearer, handler);\n};\n',
      "apps/api/src/lib/typed.ts": "type Api = Hono;\nexport const add = (api: Api) => api.get(path, list);\n",
      "apps/api/src/lib/loose.ts":
        'type Any = unknown;\nexport const add = (api: Any) => api.get("/extra", factory.defineHandler({})(guard, list).respondWith(send));\n',
      "apps/api/src/lib/type.ts": "export type Shared = Hono;\n",
      "apps/api/src/lib/user.ts":
        'import type { Shared } from "./type.ts";\nexport const add = (app: Shared, get: Handler) => app.get("/extra", get);\n',
      "apps/api/src/lib/view.ts":
        "interface Api extends Hono {}\nexport const add = (api: Api) => api.get(path, list);\n",
      "apps/api/worker.ts": 'import { app } from "./src/app";\napp.get("/users", (c) => c.json([]));\n',
    }),
    ["src/lib/late", "src/lib/loose", "src/lib/mcp", "src/lib/typed", "src/lib/user", "src/lib/view", "worker"].map(
      (name) => `apps/api/${name}.ts:2: ${moved}`,
    ),
  );
  const typed = (type, name = "app") =>
    problems(t, {
      "apps/api/src/lib/case.ts": `type Case = ${type};\nexport const add = (${name}: Case) => ${name}.get("limit", "10");\n`,
    });
  for (const type of [
    "ReturnType<typeof createApp>",
    "ReturnType<typeof factory.createApp>",
    "hono.Hono<Env>",
    "(Hono | undefined)",
    "Hono & { name: string }",
  ])
    deepEqual(typed(type), [`apps/api/src/lib/case.ts:2: ${moved}`]);
  for (const type of [
    "{ app: Hono; get(key: string, other: string): string }",
    "{ app: ReturnType<typeof createApp>; get(key: string, other: string): string }",
    'Hono["fetch"]',
    "Hono[]",
    "T extends Hono ? Map<string, string> : never",
    "Map<string, Hono>",
  ])
    deepEqual(typed(type, "ctx"), []);
  deepEqual(
    problems(t, {
      "apps/api/src/lib/case.ts":
        "interface Api extends hono.Hono {}\nexport const add = (api: Api) => api.get(path, list);\n",
    }),
    [`apps/api/src/lib/case.ts:2: ${moved}`],
  );
  const only = "Move this handler into src/features/<area>/routes.ts; src/app.ts may answer only /, /health.";
  const app = (code) => problems(t, { "apps/api/src/app.ts": `const app = factory.createApp();\n${code}\n` });
  deepEqual(app('app.on("GET", "/health", check);'), []);
  deepEqual(app('app.get("/api/docs", docs);'), [`apps/api/src/app.ts:2: ${only}`]);
  deepEqual(app('app.basePath("/users").get("/", list);'), [`apps/api/src/app.ts:2: ${only}`]);
  deepEqual(app('createApp().get("/users", list);'), [`apps/api/src/app.ts:2: ${only}`]);
  deepEqual(app("app.openapi(userRoute, getUser);"), [`apps/api/src/app.ts:2: ${only}`]);
  deepEqual(
    problems(t, {
      "apps/api/src/lib/extra.ts": 'import { Hono } from "hono";\nexport const extra = new Hono();\n',
      "apps/web/src/lib/server.ts": "export const server = factory.createApp();\n",
    }),
    [`apps/api/src/lib/extra.ts:2: ${moved}`, `apps/web/src/lib/server.ts:1: ${moved}`],
  );
  deepEqual(
    problems(t, {
      "apps/api/src/app.ts": 'app.get("/api/me", (c) => c.json({}));\nfactory.createApp().get(path, handler);\n',
    }),
    [
      "apps/api/src/app.ts:1: Move this handler into src/features/<area>/routes.ts; src/app.ts may answer only /, /health.",
      "apps/api/src/app.ts:2: Move this handler into src/features/<area>/routes.ts; src/app.ts may answer only /, /health.",
    ],
  );
});

test("a saved end-to-end test has no AI steps", (t) => {
  const pay = "apps/web/e2e/pay.test.ts";
  const noAi = "Remove agent; a saved test has no AI steps. Use screen and expect, and explore with e2e explore.";
  const given = (from, to) => problems(t, { [pay]: E2E.replace(from, to) });
  deepEqual(given("({ screen })", "({ screen, agent })"), [`${pay}:5: ${noAi}`]);
  deepEqual(given("({ screen })", "({ screen, agent } = {})"), [`${pay}:5: ${noAi}`]);
  deepEqual(given("({ screen }) => {", "(all) => {\n  const { agent } = all;"), [`${pay}:6: ${noAi}`]);
  deepEqual(given("({ screen }) => {", "(all) => {\n  await all.agent.act('pay');"), [`${pay}:6: ${noAi}`]);
  const each = (rows, params) =>
    given(/^test\([^]*?\(\{ screen \}\)/m, `test.each(${rows})("pays %s", async (${params})`);
  for (const [rows, params] of [
    ["[{ id: 1 }]", "row, { agent, screen }"],
    ["[[1, 2]]", "a, b, { agent, screen }"],
    ["[A, B]", "a, b, { agent, screen }"],
  ])
    deepEqual(each(rows, params), [`${pay}:5: ${noAi}`]);
  deepEqual(each('[{ agent: "A" }]', "{ agent }, { screen }"), []);
  deepEqual(problems(t, { [ORDERS]: API.replace("{ signal }", "{ signal, agent }") }), []);
});

test("workers is a whole number of 1 or more, written in digits", (t) => {
  const file = "apps/web/e2e.config.ts";
  const workers = (setting) => problems(t, { [file]: CONFIG.replace("  workers: 1,\n", setting) });
  for (const count of ["1", "4", "16"]) deepEqual(workers(`  workers: ${count},\n`), [], count);
  const refused = [
    "",
    "  workers,\n",
    "  workers: 4,\n  workers: 1,\n",
    ...[
      "0",
      "-1",
      "1.5",
      "4n",
      '"4"',
      '"50%"',
      "undefined",
      "count",
      "2 * 2",
      "isLocal ? 4 : 1",
      "Number(process.env.WORKERS)",
      "process.env.WORKERS ?? 4",
      "availableParallelism()",
    ].map((value) => `  workers: ${value},\n`),
  ];
  for (const setting of refused)
    deepEqual(workers(setting), [`${file}: Set workers: 1 or a higher whole number in digits.`], setting);
});

test("the end-to-end layout is the same in every app", (t) => {
  const file = "apps/web/e2e.config.ts";
  const config = (from, to) => problems(t, { [file]: CONFIG.replace(from, to) });
  deepEqual(config("retries: 0", "retries: 2"), [`${file}: Set retries: 0.`]);
  deepEqual(config('cache: "off"', 'cache: "read-only"'), [`${file}: Set cache: "off".`]);
  deepEqual(config('"e2e/*.test.ts"', '"e2e/cart.test.ts"'), [`${file}: Set tests: ["e2e/*.test.ts"].`]);
  deepEqual(config("engine: web() }", "engine: web() }, { name: 'phone' }"), [
    `${file}: Set targets with exactly one target.`,
  ]);
  deepEqual(config('"#e2e/areas.fixture.ts"', '"#e2e/other.fixture.ts"'), [
    `${file}: Import { areas } from "#e2e/areas.fixture.ts".`,
  ]);
  deepEqual(config("  retries: 0", "  ...shared,\n  retries: 0"), [
    `${file}: Write every setting in defineConfig instead of spreading an object into it.`,
  ]);
  deepEqual(config("export default config", "export default { ...config, retries: 1 }"), [
    `${file}: Export defineConfig({ ... }) as the default, with the settings written inside it.`,
  ]);
  deepEqual(config("export default", "Object.assign(config, { retries: 2 });\nexport default"), [
    `${file}: Use config only in export default, so the settings inside defineConfig are the ones that run.`,
  ]);
  for (const agents of ["{ default: { model } }", "explorers"])
    deepEqual(config('explorers({ context: "This is a shop." })', agents), [
      `${file}: Set agents: explorers({ context }).`,
    ]);
  deepEqual(config("@mapringg/jigo/e2e/explorers", "./explorers.ts"), [
    `${file}: Import { explorers } from "@mapringg/jigo/e2e/explorers".`,
  ]);
  const areas = "apps/web/e2e/areas.fixture.ts";
  deepEqual(problems(t, { [areas]: AREAS.replace("@mapringg/jigo/e2e/areas", "shared/changed-areas") }), [
    `${areas}: ${AREAS_HELP}`,
  ]);
  deepEqual(problems(t, { [areas]: 'export const areas = { name: "areas" };' }), [`${areas}: ${AREAS_HELP}`]);
  deepEqual(problems(t, {}, without(file)), [
    `${file}: Add it: import { areas } from "#e2e/areas.fixture.ts" and { explorers } from "@mapringg/jigo/e2e/explorers", and export defineConfig({ ... }) as the default, with tests: ["e2e/*.test.ts"], targets with exactly one target, agents: explorers({ context }), filters: [areas], retries: 0, workers: 1 or a higher whole number in digits, cache: "off", reporters: ["list", htmlReporter()].`,
  ]);
  deepEqual(config("export default", "config.retries = 2;\nexport default"), [
    `${file}: Use config only in export default, so the settings inside defineConfig are the ones that run.`,
  ]);
  deepEqual(problems(t, { "apps/web/e2e/pay.test.ts": E2E.replace('tags: ["shop"]', "retries: 2") }), [
    "apps/web/e2e/pay.test.ts:5: Delete retries; a test passes the first time or it fails.",
  ]);
  deepEqual(
    problems(
      t,
      {
        "package.json": json({ scripts: { e2e: "pnpm --filter web e2e" } }),
        "apps/web/package.json": json({ dependencies: { next: "16" }, scripts: { e2e: `${RUN} --retries 2` } }),
        "e2e.config.mjs": "",
        [`${SKILL}/SKILL.md`]: "",
      },
      without("apps/web/e2e/areas.fixture.ts"),
    ),
    [
      `apps/web/package.json: Set the e2e script to "${RUN}".`,
      `apps/web/package.json: Set the e2e:changed script to "${RUN} --changed-since origin/<base>".`,
      `apps/web/package.json: Set the e2e:explore script to "${EXPLORE}".`,
      `apps/web/package.json: Set the e2e:report script to "${REPORT}".`,
      `apps/web/e2e/areas.fixture.ts: Add the map from folder to test tag that e2e:changed reads. ${AREAS_HELP}`,
      `package.json: Set the e2e script to "${ROOT_RUN} e2e".`,
      `package.json: Set the e2e:changed script to "${ROOT_RUN} e2e:changed".`,
      `package.json: Set the e2e:report script to "${ROOT_RUN} e2e:report".`,
      "e2e.config.mjs: Delete it; each app with pages has one apps/<app>/e2e.config.ts.",
      `${SKILL}/SKILL.md: Link references/e2e.md.`,
    ],
  );
  deepEqual(problems(t, {}, without(`${SKILL}/references/e2e.md`)), [
    `${SKILL}/references/e2e.md: Add the app's end-to-end notes.`,
  ]);
  deepEqual(problems(t, { [`${SKILL}/SKILL.md`]: "" }, without(`${SKILL}/references/e2e.md`)), [
    `${SKILL}/references/e2e.md: Add the app's end-to-end notes.`,
    `${SKILL}/SKILL.md: Link references/e2e.md.`,
  ]);
});

test("the e2e:report scripts record a video of every test, word for word", (t) => {
  const app = (report) =>
    problems(t, { "apps/web/package.json": uiApp({ next: "16" }, { scripts: { ...scripts, "e2e:report": report } }) });
  const root = (report) => problems(t, { "package.json": json({ scripts: { ...rootScripts, "e2e:report": report } }) });
  deepEqual(app(REPORT), []);
  for (const report of [undefined, RUN, `${RUN} --video`, `${RUN} --video off`, `${REPORT} --tag shop`])
    deepEqual(app(report), [`apps/web/package.json: Set the e2e:report script to "${REPORT}".`]);
  for (const report of [undefined, `${ROOT_RUN} e2e`, "pnpm -r e2e:report"])
    deepEqual(root(report), [`package.json: Set the e2e:report script to "${ROOT_RUN} e2e:report".`]);
});

test("ignored but tracked and linked test files still count", (t) => {
  const hidden = "apps/web/src/lib/hidden.test.ts";
  const root = tree(t, { ...SHOP, ".gitignore": "hidden.test.ts\n", [hidden]: "" });
  symlinkSync("pattern.ts", join(root, "apps/web/src/lib/linked.test.ts"));
  execFileSync("git", ["add", "-Af"], { cwd: root });
  deepEqual(appTestProblems(root), [`${hidden}: ${GONE}`, `apps/web/src/lib/linked.test.ts: ${GONE}`]);
});

const JIGO = join(import.meta.dirname, "..");
const STOPPED = "jigo stopped before it checked everything, so it lists no problems: ";
const cli = (jigo, root, args = ["--docs"], event = "") => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(jigo, "core/cli/check-pr.mjs"), ...args], {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, GITHUB_EVENT_NAME: event, JIGO_INSTRUCTION_TOKENS: "none" },
  });
  return { status, out: stdout + stderr };
};
const stops = (root, why, jigo = JIGO) => deepEqual(cli(jigo, root), { status: 2, out: `${STOPPED}${why}\n` });
const git = (root, ...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
const add = (root, ...extra) => git(root, "add", "-A", ...extra);

test("a missing package stops the check and lists nothing", (t) => {
  const jigo = folder(t, {});
  for (const name of ["core", "typescript", "packages", "ratchet", "package.json"])
    cpSync(join(JIGO, name), join(jigo, name), { recursive: true, filter: (path) => !path.endsWith("node_modules") });
  const root = tree(t, without(ORDERS));
  const missing = (name) =>
    `the package ${name} is not installed; run pnpm install --frozen-lockfile --ignore-scripts in ${jigo}, then run jigo again.`;
  stops(root, missing("yaml"), jigo);
  mkdirSync(join(jigo, "node_modules"));
  symlinkSync(join(JIGO, "node_modules/yaml"), join(jigo, "node_modules/yaml"));
  stops(root, missing("oxc-parser"), jigo);
  stops(tree(t, { "apps/web/package.json": uiApp({ next: "16" }) }), missing("oxc-parser"), jigo);
  stops(tree(t, { "apps/api/package.json": json({ dependencies: { hono: "5" } }) }), missing("oxc-parser"), jigo);
  symlinkSync(join(JIGO, "node_modules/oxc-parser"), join(jigo, "node_modules/oxc-parser"));
  const full = cli(jigo, root);
  deepEqual([full.status, full.out.includes(`${ORDERS}: Add the API test`)], [1, true]);
});

test("a checkout jigo cannot read in full stops the check", (t) => {
  const root = tree(t, SHOP);
  stops(join(root, "apps/web"), "this folder is apps/web; run jigo from the root of the repository.");
  writeFileSync(join(root, "apps/web/package.json"), "{");
  deepEqual(cli(JIGO, root).out.startsWith(`${STOPPED}apps/web/package.json is not valid JSON: `), true);
  writeFileSync(join(root, "apps/web/package.json"), SHOP["apps/web/package.json"]);
  add(root);
  git(root, "-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-qm", "Base");
  git(root, "sparse-checkout", "set", "--no-cone", "/*", "!/apps/api/src/app.ts");
  stops(
    root,
    "git left 1 tracked files out of this checkout, such as apps/api/src/app.ts; run git sparse-checkout disable, then run jigo again.",
  );
  git(root, "sparse-checkout", "disable");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  mkdirSync(join(root, "apps/admin"));
  git(root, "update-index", "--add", "--cacheinfo", `160000,${head},apps/admin`);
  stops(root, "the submodule apps/admin is empty; run git submodule update --init, then run jigo again.");
  rmSync(join(root, ".git/HEAD"));
  deepEqual(cli(JIGO, root).out.startsWith(`${STOPPED}git rev-parse failed: fatal: `), true);
});

test("a file, folder or page list jigo cannot read is a problem of its own", (t) => {
  const file = "apps/api/src/lib/user.ts";
  deepEqual(problems(t, { [file]: 'export const add = app.get("/users", (c) => {' }), [
    `${file}: Fix the syntax error; jigo cannot read this file.`,
  ]);
  const root = tree(t, { ...SHOP, "packages/shop/a.ts": "" });
  symlinkSync("../packages/shop", join(root, "apps/shop"));
  symlinkSync("loop", join(root, "apps/loop"));
  const linked = (...names) =>
    names.map(
      (name) =>
        `apps/${name}: Replace this link with the folder it points to, or delete it; jigo does not look inside linked folders.`,
    );
  deepEqual(appTestProblems(root), linked("loop", "shop"));
  symlinkSync("../gone", join(root, "apps/ghost"));
  add(root);
  deepEqual(appTestProblems(root), linked("ghost", "loop", "shop"));
  const broken = "Fix the syntax error; jigo cannot read this file.";
  for (const name of ["apps/web/e2e.config.ts", "apps/web/e2e/areas.fixture.ts"])
    deepEqual(problems(t, { [name]: `${SHOP[name]}const x = (\n` }), [`${name}: ${broken}`]);
  const screens = "apps/line/src/lib/navigation.ts";
  deepEqual(problems(t, { [screens]: `${SHOP[screens]}const x = (;\n` })[0], `${screens}: ${broken}`);
});

test("jigo pr says so when it checks nothing", (t) => {
  const root = tree(t, SHOP);
  deepEqual(cli(JIGO, root, []), {
    status: 2,
    out: "jigo pr checked nothing: it runs in CI on a pull request. Run jigo check here.\n",
  });
  deepEqual(cli(JIGO, root, [], "push"), {
    status: 0,
    out: "jigo pr checked nothing: it runs on pull_request events, and this is push.\n",
  });
});

test("a repo with pages needs a verify skill, and one with only an API does not", (t) => {
  const missing = ".claude/skills/verify-<name>/SKILL.md: Add the verify skill that holds the app's flow files.";
  const isMissing = (files) => problems(t, files, {}).includes(missing);
  for (const kind of [{ next: "16" }, { astro: "6" }, { vite: "8", react: "19" }])
    deepEqual(isMissing({ "apps/web/package.json": uiApp(kind) }), true);
  deepEqual(isMissing({ "apps/api/package.json": json({ dependencies: { hono: "4" } }) }), false);
  deepEqual(isMissing({ "packages/ui/package.json": json({ dependencies: { vite: "8", react: "19" } }) }), false);
});
