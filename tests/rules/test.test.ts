import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "../tree.ts";

const CONFIG = path.join(import.meta.dirname, "./only-jigo/oxlint.config.ts");
const API = "apps/api/src/routes/tags.test.ts";
const SCREEN = "apps/web/e2e/home/tags.test.ts";
const HELPER = "apps/web/e2e/home/tags.fixture.ts";
const API_HELPER = "apps/api/src/lib/tags.fixture.ts";

function lint(files: Readonly<Record<string, string>>) {
  const cwd = tree({
    "apps/api/package.json": '{ "dependencies": { "hono": "1.0.0" } }',
    "apps/web/package.json":
      '{ "dependencies": { "@tanstack/react-router": "1.0.0" } }',
    ...files,
  });
  const run = (...args: string[]) =>
    spawnSync(
      "bun",
      ["lint", "--no-script", "--config", CONFIG, "-f", "unix", ...args],
      { cwd, encoding: "utf8" },
    ).stdout;
  return {
    run,
    read: (file: string) => readFileSync(path.join(cwd, file), "utf8"),
  };
}

function repaired(text: string, file = API) {
  const { run, read } = lint({ [file]: text });
  const found = run();
  run("--fix");
  return { found, left: run(), text: read(file) };
}

type Bad = [name: string, file: string, text: string, message: string];
const bad: Bad[] = [
  [
    "a group",
    API,
    'describe("tags", () => {});\ntest("a", () => {});\n',
    "Write the tests without describe",
  ],
  [
    "a group in an end-to-end test",
    SCREEN,
    'test.describe("Tags", () => {});\ntest("A", () => {});\n',
    "Write the tests without describe",
  ],
  [
    "a group with set-up of its own",
    API,
    'describe("a", () => {\n  test.override({ plan: "free" });\n  test("a", () => {});\n});\n',
    "go in a file of their own",
  ],
  [
    "a table with a time limit",
    API,
    'test("a", () => {}, 1000);\ntest.each(rows)("a", (row) => use(row), 1000);\n',
    "Use test.for instead",
  ],
  [
    "a group for each row",
    API,
    'describe.each(["a"])("%s", () => {});\ntest("a", () => {});\n',
    "Write the tests without describe",
  ],
  [
    "a group under another name",
    API,
    'import { describe as group } from "vitest";\ntest("a", () => {});\n',
    "Write the tests without describe",
  ],
  [
    "a clean-up after each test",
    API,
    'afterEach(() => {});\ntest("a", () => {});\n',
    "Clean up in the fixture",
  ],
  [
    "a clean-up after each end-to-end test",
    SCREEN,
    'test.afterEach(() => {});\ntest("A", () => {});\n',
    "after its call to provide",
  ],
  [
    "a test under another name",
    API,
    'import { test as it } from "#/lib/app.fixture.ts";\ntest("a", () => {});\n',
    "Use one test in each file",
  ],
  [
    "a second test in the file",
    SCREEN,
    'const signedOut = test.extend({});\ntest("A", () => {});\n',
    "Use one test in each file",
  ],
  [
    "a short name for a response",
    API,
    'test("a", async () => {\n  const { res } = await send();\n});\n',
    "Call an HTTP response response",
  ],
  [
    "an answer called response",
    API,
    'test("a", async () => {\n  use(parseJson(schema, response.body));\n});\n',
    "so call it answer",
  ],
  [
    "a capital in an API test",
    API,
    'test("Adds a tag", () => {});\n',
    "with a small letter",
  ],
  [
    "a capital in a table of API tests",
    API,
    'test.for(["a"])("Adds %s", (tag) => {});\n',
    "with a small letter",
  ],
  [
    "a small letter in an end-to-end test",
    SCREEN,
    'test("adds a tag", () => {});\n',
    "with a capital",
  ],
  [
    "a check that something is hidden",
    SCREEN,
    'test("A", async () => expect(dialog).toBeHidden());\n',
    "Use toHaveCount(0)",
  ],
  [
    "a check that something is not hidden",
    SCREEN,
    'test("A", async () => expect(dialog).not.toBeHidden());\n',
    "Use toBeVisible()",
  ],
  [
    "a response called answer that is read as text",
    SCREEN,
    'test("A", async () => {\n  const answer = await request.get("/sitemap-0.xml");\n  use(await answer.text());\n});\n',
    "Call an HTTP response response",
  ],
  [
    "a callback given by name",
    API,
    'test.each(["a"])("value %s", checks);\n',
    "Use test.for instead",
  ],
  [
    "test.for that takes one value from lists of two",
    API,
    'test.for([[1, 2]])("a", ([n]) => use(n));\n',
    "Write each row as an object",
  ],
  [
    "test.for that takes a list apart in its body",
    API,
    'test.for([[1, 2]])("a", async (row, { app }) => {\n  const [, n] = row;\n  app(n);\n});\n',
    "Write each row as an object",
  ],
  [
    "test.for that takes two values from a list",
    API,
    'test.for(rows)("a", ([a, b]) => use(a, b));\n',
    "Write each row as an object",
  ],
  [
    "a new response that is read as text",
    API_HELPER,
    'export const answer = new Response("abc");\nexport const text = await answer.text();\n',
    "Call an HTTP response response",
  ],
  [
    "a table of objects written elsewhere",
    API,
    'test.each(objects)("adds $tag", ({ tag }, { app }) => app(tag));\n',
    "Use test.for instead",
  ],
  [
    "a table of objects whose test takes a second value",
    API,
    'test.each([{ tag: "a" }])("adds $tag", ({ tag }, { app }) => app(tag));\n',
    "Use test.for instead",
  ],
  [
    "two tables with one name",
    API,
    'test.each(["a"])("%s", (tag) => use(tag));\ntest.each(["b"])("%s", (tag) => use(tag));\n',
    "give each one a name of its own",
  ],
  ...[
    'test.concurrent("a", () => {});',
    'test.concurrent.for(["a"])("%s", () => {});',
    'test("a", { concurrent: true }, () => {});',
    'test("a", { "concurrent": true }, () => {});',
    'test.for(["a"])("%s", { concurrent: true }, () => {});',
  ].map((code): Bad => [
    `tests that run at the same time, ${code}`,
    API,
    `${code}\n`,
    "Run tests one after another",
  ]),
  ...[HELPER, API_HELPER].flatMap((file): Bad[] => [
    [
      `a response called answer, in ${file}`,
      file,
      "export async function read(request) {\n  const answer = await request.get('/tags');\n  return answer.json();\n}\n",
      "Call an HTTP response response",
    ],
    [
      `a response called res, in ${file}`,
      file,
      "export const statusOf = (res) => res.status;\n",
      "Call an HTTP response response",
    ],
    [
      `an answer called response, in ${file}`,
      file,
      "export const read = (response) => parseJson(schema, response.body);\n",
      "so call it answer",
    ],
  ]),
  [
    "the test of vitest",
    API,
    'import { expect, test } from "vitest";\ntest("a", () => {});\n',
    "Take test from #/lib/app.fixture.ts",
  ],
  [
    "the test of vitest in a helper",
    API_HELPER,
    'import { test as base } from "vitest";\nexport const test = base.extend({});\n',
    "Take test from #/lib/app.fixture.ts",
  ],
  ...[
    "async function signedInAs(name) {}",
    "const loggedIn = async () => {};",
    "async function logInAdmin() {}",
  ].map((helper): Bad => [
    `another name for signIn, ${helper}`,
    API_HELPER,
    `${helper}\nuse(signedInAs, loggedIn, logInAdmin);\n`,
    "Call it signIn",
  ]),
  [
    "the test of bun:test in a helper",
    API_HELPER,
    'import { test as base } from "bun:test";\nexport const test = base.extend({});\n',
    "Take test from #/lib/app.fixture.ts",
  ],
  [
    "a fixture with another name for signIn",
    API_HELPER,
    "export const test = base.extend({ signedIn: async ({ clock }, provide) => provide(clock) });\n",
    "Call it signIn",
  ],
  [
    "a sign-in of its own in a test file",
    API,
    'async function signIn() {}\ntest("a", async () => signIn());\n',
    "Take it from the test",
  ],
  [
    "another name for signIn in a test file",
    API,
    'async function signInAs() {}\ntest("a", async () => signInAs());\n',
    "Move it to #/lib/app.fixture.ts",
  ],
  [
    "stubEnv in a fixture for a whole file",
    API_HELPER,
    'export const test = base.extend({ relay: [async ({ stubEnvForFile }, provide) => {\n  stubEnv({ LIMIT: "1" });\n  await provide(stubEnvForFile);\n}, { auto: true, scope: "file" }] });\n',
    "Take stubEnvForFile from the fixture's first parameter",
  ],
  [
    "stubEnv behind a condition in a fixture for a whole file",
    API_HELPER,
    'export const test = base.extend({ relay: [async ({ stubEnvForFile }, provide) => {\n  if (env.LIMIT === "1") {\n    stubEnv({ LIMIT: "2" });\n  }\n  await provide(stubEnvForFile);\n}, { scope: "file" }] });\n',
    "Take stubEnvForFile from the fixture's first parameter",
  ],
  [
    "a test that tries again",
    API,
    'test("a", { retry: 1, timeout: 50 }, () => {});\n',
    "Delete retry",
  ],
  [
    "a test that tries again, with its options last",
    API,
    'test("a", () => {}, { retry: 1 });\n',
    "Delete retry",
  ],
  [
    "a table of tests that try again",
    API,
    'test.for(["a"])("%s", { retry: 1 }, (tag) => use(tag));\n',
    "Delete retry",
  ],
  ...[
    "mySignIn",
    "[mySignIn, { auto: true }]",
    "[async ({ clock }, provide) => provide(clock), { auto: true }]",
  ].map((value): Bad => [
    `a fixture signedIn given as ${value}`,
    API_HELPER,
    `export const test = base.extend({ signedIn: ${value} });\n`,
    "Call it signIn",
  ]),
  [
    "a helper that the test already gives",
    API,
    'import { clock } from "#/lib/test.fixture.ts";\ntest("a", () => clock(0));\n',
    "Take it from the test",
  ],
  ...[API, API_HELPER].flatMap((file) =>
    (
      [
        ["vi.setSystemTime(0);", "Set the time with clock"],
        ["vi.useFakeTimers();", "Set the time with clock"],
        ['vi.useFakeTimers({ toFake: ["Date"] });', "Set the time with clock"],
        [
          'vi.useFakeTimers({ toFake: ["setTimeout"] });',
          'Without "Date", the test runs at the real time',
        ],
        ['subscribe("console.error", read);', "Read what the API logged"],
        [
          'diagnostics.subscribe("console.error", read);',
          "Read what the API logged",
        ],
        [
          'diagnostics.channel("console.error").subscribe(read);',
          "Read what the API logged",
        ],
        [
          '(env as { LIMIT: string }).LIMIT = "1";',
          "Change a setting with stubEnv",
        ],
        ['env.LIMIT = "1";', "Change a setting with stubEnv"],
        ["delete env.LIMIT;", "Change a setting with stubEnv"],
        [
          'Object.assign(env, { LIMIT: "1" });',
          "Change a setting with stubEnv",
        ],
        [
          'Reflect.deleteProperty(env, "LIMIT");',
          "Change a setting with stubEnv",
        ],
      ] as const
    ).map(([line, message]): Bad => [
      `${line} in ${file}`,
      file,
      `test("a", () => {\n  ${line}\n});\n`,
      message,
    ]),
  ),
  [
    "vi.stubEnv, which changes the shell and not env",
    API,
    'test("a", () => {\n  vi.stubEnv("LIMIT", "1");\n});\n',
    "call vi.stubEnv in a .fixture.ts file",
  ],
  ...["mock", "doMock", "stubGlobal", "spyOn"].map((fake): Bad => [
    `vi.${fake} in a helper`,
    API_HELPER,
    `export const start = () => vi.${fake}(a, "b");\n`,
    "Run the real code",
  ]),
  ...[HELPER, API_HELPER].flatMap((file): Bad[] => [
    [
      `a helper of another file, in ${file}`,
      file,
      'export { open } from "./other.fixture.ts";\n',
      "Import it from the file that owns it",
    ],
    [
      `all helpers of another file, in ${file}`,
      file,
      'export * from "./other.fixture.ts";\n',
      "Import it from the file that owns it",
    ],
    [
      `a fixture on its own, in ${file}`,
      file,
      'export const test = base.extend("tag", async ({ clock }, provide) => provide(clock));\n',
      "Write all fixtures in one object",
    ],
    [
      `a fixture that calls provide use, in ${file}`,
      file,
      "export const test = base.extend({ tag: async ({ clock }, use) => use(clock) });\n",
      "Call it provide",
    ],
    [
      `a clean-up in onCleanup, in ${file}`,
      file,
      "export const start = (fixture) => fixture.onCleanup(stop);\n",
      "Clean up on the lines after",
    ],
  ]),
  [
    "a check that something is hidden, in a helper",
    HELPER,
    "export const isGone = async () => expect(dialog).toBeHidden();\n",
    "Use toHaveCount(0)",
  ],
];

test.for(bad)("refuses %s", ([, file, text, message]) => {
  expect.hasAssertions();
  const { found, left } = repaired(text, file);
  expect(found).toContain(message);
  expect(left).toContain(message);
});

test("a test file is told to take helpers from the test, a helper file to import them", () => {
  expect.hasAssertions();
  const text =
    'test("a", () => {\n  vi.setSystemTime(0);\n  env.LIMIT = "1";\n  subscribe("console.error", read);\n});\n';
  const { run } = lint({ [API]: text, [API_HELPER]: text });
  const lines = run()
    .split("\n")
    .filter((line) => /with (?:clock|stubEnv|recordErrors)\(/u.test(line));
  expect(lines).toHaveLength(6);
  for (const line of lines) {
    expect(line.includes("from #/lib/test.fixture.ts"), line).toBe(
      line.startsWith(API_HELPER),
    );
  }
});

test("leaves good tests alone", () => {
  expect.hasAssertions();
  const { run } = lint({
    [API]: `import { test } from "#/lib/app.fixture.ts";
test("LINE signs a person in", async ({ signIn }) => {
  expect.hasAssertions();
  const text = \`first

third\`;
  const response = await signIn().get("/tags");
  const answer = { status: response.status, body: await response.json() };
  expect(answer.body).toBe(text);
});
test("is on its own", { concurrent: false }, () => {
  expect.hasAssertions();
  expect(1).toBe(1);
});
test("80% is allowed", async () => {
  expect.hasAssertions();
  expect.assertions(2);
  fake("GET https://a.test/", () => {
    expect(1).toBe(1);
  });
  expect(1).toBe(1);
});
test("checks each one", () => {
  expect.hasAssertions();
  expect.assertions(2);
  for (const tag of tags) {
    expect(tag).toBe("a");
  }
});
test("reads a schema", () => {
  expect.hasAssertions();
  expect(z.string().describe("a name")).toBe(1);
});
test("calls no check", () => {
  expect.assertions(0);
  fake("GET https://a.test/", check);
});
test("reads a file, and a real response", async () => {
  expect.hasAssertions();
  const answer = new Blob(["a"]);
  const response = new Response("a");
  expect(response.body).toBeInstanceOf(ReadableStream);
  use({ res: response }, await answer.text());
});
test("closes at midnight", async ({ signIn, clock, stubEnv, recordErrors }) => {
  expect.hasAssertions();
  const lines = recordErrors();
  stubEnv({ LIMIT: "1" });
  clock("2026-01-31T17:00:00Z");
  await signIn("ada");
  expect(lines).toBe(Date.now());
});
test("reads a page, and a file from a response", async () => {
  expect.hasAssertions();
  const page = await request.get("/sitemap-0.xml");
  const answer = await page.blob();
  expect([await page.text(), await answer.text()]).toBe(1);
});
test("reads a file from a helper", async () => {
  expect.hasAssertions();
  const answer = await download("tags");
  const { result } = await exportTags();
  await store().then(async (result) => result.text());
  expect([await answer.text(), await result.bytes()]).toBe(1);
});
test("reads files", () => {
  expect.hasAssertions();
  const read = (answer: Blob) => answer.text();
  const readOne = async ({ answer }: { answer: Blob }) => answer.text();
  expect([read, readOne]).toBe(1);
});
test("waits", async () => {
  expect.hasAssertions();
  await new Promise((res) => {
    page.once("load", res);
  });
  expect(1).toBe(1);
});
test.for(["ab", "cd"])("splits %s", (text) => {
  const [first] = text;
  expect(first).toBe(text);
});
test.for([["a", "b"], []])("keeps the list %j", (tags, { app }) => {
  expect(tags).toBe(app);
});
test.for([["a"], ["b"]])("keeps the list of one %j", (tags) => {
  expect(tags).toBe(tags);
});
test.for([{ row: ["a", "b"] }])("keeps the row $row", ({ row }) => {
  const [first] = row;
  expect(first).toBe("a");
});
test.for([{ name: "none", tags: [] }])("counts $name", ({ tags }) => {
  expect(tags).toBe(tags);
});
`,
    [API_HELPER]: `import { onTestFinished, vi } from "vitest";
import { test as base } from "#/lib/test.fixture.ts";
Object.assign(env, { LIMIT: "1" });
const loginUrl = () => "/login";
const logInfo = () => vi.useRealTimers();
const signedInAt = () => 1;
const rows = [["a", 1]].map(([name], use) => [name, use]);
async function signIn(name) {
  return client(name, rows, loginUrl(), logInfo(), signedInAt());
}
export function startChild() {
  vi.stubEnv("LIMIT", "2");
  subscribe("console.warn", startChild);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  onTestFinished(() => vi.unstubAllEnvs());
}
export const test = base.extend({
  now: "2026-06-01T00:00:00Z",
  signedIn: false,
  loggedIn: [false, { injected: true }],
  signedInAs: { role: "guest" },
  loggedInUser: undefined,
  signedInUser: null as string | null,
  token: [
    async ({ stubEnv }, provide) => {
      const token = { scope: "file" };
      stubEnv({ LIMIT: "1" });
      await provide(token);
    },
    { auto: true },
  ],
  signIn: async ({ clock }, provide) => provide(signIn),
  limits: [
    async ({ stubEnvForFile }, provide) => {
      stubEnvForFile({ LIMIT: "1" });
      await provide((LIMIT) => stubEnv({ LIMIT }));
    },
    { scope: "file" },
  ],
  tag: [
    async ({ stubEnv }, provide) => {
      stubEnv({ LIMIT: "3" });
      await provide("a");
      await clear();
    },
    { auto: true },
  ],
});
`,
    [SCREEN]: `import { test } from "#e2e/shared/app.fixture.ts";
test("Tags leave the list", async ({ screen }) => {
  await expect(screen.getByRole("dialog")).toHaveCount(0);
  await expect(screen.getByRole("menu")).not.toBeVisible();
});
`,
  });
  expect(run().trim()).toBe("");
});

test("repairs a table of plain values", () => {
  expect.hasAssertions();
  expect(
    repaired(
      'test.each(["a", 1, true])("with %s it answers", async (tag) => {\n  use(tag);\n\n  use(1);\n}, 1000);\n',
    ).text,
  ).toBe(
    'test.for(["a", 1, true])("with %s it answers", async (tag) => {\n  use(tag);\n  use(1);\n}, 1000);\n',
  );
  expect(
    repaired('test.each(["a"])("Opens %s", async (tag) => use(tag));\n', SCREEN)
      .text,
  ).toBe('test.for(["a"])("Opens %s", async (tag) => use(tag));\n');
});

const unsure: [name: string, code: string][] = [
  [
    "whose rows are written elsewhere",
    'test.each(rows)("a %s", (tag) => use(tag));\n',
  ],
  [
    "with null, which test.for prints as undefined",
    'test.each(["a", null])("%s", (tag) => use(tag));\n',
  ],
  [
    "with a list of one value",
    'test.each([["a"], ["b"]])("%s", (tag) => use(tag));\n',
  ],
  ["with a written type", 'test.each<Row>(["a"])("%s", (tag) => use(tag));\n'],
  [
    "whose name prints two values",
    'test.each(["a"])("%s %s", (tag) => use(tag));\n',
  ],
  [
    "with a default value",
    'test.each(["a"])("%s", (a = expect(1).toBe(1)) => use(a));\n',
  ],
  ["whose test takes no value", 'test.each(["a"])("%s", () => use(1));\n'],
  [
    "whose test is an ordinary function",
    'test.each(["a"])("%s", function (tag) {\n  use(arguments, tag);\n});\n',
  ],
];

test.each(unsure)("leaves to a person a table %s", (_name, text) => {
  expect.hasAssertions();
  const { found, text: after } = repaired(text);
  expect(found).toMatch(/Write each row as an object|Use test\.for/u);
  expect(after).toBe(text);
});

test("gives no two tests in a file the same name when it repairs a table", () => {
  expect.hasAssertions();
  const text = [
    'test.each(["a"])("%s", (tag) => use(tag));\n',
    'test.each(["b"])("%s", (tag) => use(tag));\n',
    'test.each(["c"])("adds %s", (tag) => use(tag));\n',
    'test("adds %s", () => {});\n',
    'test.each(["d"])("has %s", (tag) => use(tag));\n',
    "test(`has %s`, () => {});\n",
  ].join("");
  expect(repaired(text).text).toBe(text);
});

const count = (text: string, part: string) => text.split(part).length - 1;

test("reports each res once", () => {
  expect.hasAssertions();
  const text =
    'test("a", async () => {\n  const { res } = await send();\n  use(await res.json(), { answer: res });\n});\nconst read = (res) => res.status;\n';
  for (const file of [API, SCREEN, HELPER, API_HELPER]) {
    expect(count(repaired(text, file).found, "HTTP response"), file).toBe(2);
  }
});

const LOADING = "This runs while the file loads";
const DATES = `const early = () => new Date();
const twice = () => [early()];
const at = (now = new Date()) => now;
const ticket = (isClosed = false) => (isClosed ? new Date() : null);
const maker = () => () => Date.now();
function local() {
  const now = () => Date.now();
  return [1].map(now);
}
`;
const LINE = (DATES.match(/\n/gu)?.length ?? 0) + 2;

const atOnce = [
  "const NOW = Date.now();",
  "export const NOW = { at: [Date()] };",
  "const NOW = twice();",
  "const NOW = later();",
  "const NOW = at();",
  "const NOW = await load().then(() => new Date());",
  "class Clock { public static at = Date.now(); }",
  "const DAYS = [1, 2].map((day) => Date.now() - day);",
  "beforeAll(() => use(Date.now()));",
];

const inTime = [
  "const read = () => Date.now();",
  "const NOW = maker();",
  "const NOW = lost();",
  "const NOW = ticket();",
  "const NOW = prices();",
  "const NOW = new Date(0);",
  'test("a", async ({ clock }) => {\n  clock(0);\n  use(early(), Date.now());\n});',
  "export const test = base.extend({ at: async ({ clock }, provide) => provide(clock(Date.now())) });",
  "class Clock {\n  public read() {\n    return Date.now();\n  }\n}",
];

const fileOf = (kind: string, index: number, end: string) =>
  `apps/api/src/${end === "test" ? "routes" : "lib"}/${kind}-${index}.${end}.ts`;

test("a date that is read while a file loads is reported, also behind a helper", () => {
  expect.hasAssertions();
  const helpers = {
    "apps/api/src/lib/days.fixture.ts":
      'import { today } from "./today.fixture.ts";\nexport const later = () => today();\n',
    "apps/api/src/lib/lost.fixture.ts":
      'import { lost } from "./found.fixture.ts";\nexport { lost };\n',
    "apps/api/src/lib/found.fixture.ts":
      'import { lost } from "./lost.fixture.ts";\nexport { lost };\n',
    "apps/api/src/lib/dates.ts":
      "export const startOfDay = () => new Date();\n",
    "apps/api/src/services/prices.ts":
      'import { startOfDay } from "#/lib/dates.ts";\nexport const prices = () => startOfDay();\n',
    "apps/api/src/lib/today.fixture.ts":
      "export const today = () => new Date();\n",
  };
  const header = `import { later } from "#/lib/days.fixture.ts";\nimport { lost } from "#/lib/lost.fixture.ts";\nimport { prices } from "#/services/prices.ts";\n${DATES}`;
  const files = ["test", "fixture"].flatMap((end) => [
    ...atOnce.map((code, index) => [fileOf("once", index, end), code]),
    ...inTime.map((code, index) => [fileOf("time", index, end), code]),
  ]);
  const { run } = lint({
    ...helpers,
    ...Object.fromEntries(
      files.map(([file, code]) => [file, `${header}${code}\n`]),
    ),
  });
  const lines = run()
    .split("\n")
    .filter((line) => line.includes(LOADING))
    .map((line) => line.split(":", 2).join(":"));
  expect(lines.toSorted()).toStrictEqual(
    ["lib", "routes"]
      .flatMap((folder) =>
        atOnce.map((_, index) =>
          fileOf("once", index, folder === "lib" ? "fixture" : "test"),
        ),
      )
      .map((file) => `${file}:${LINE + 2}`)
      .toSorted(),
  );
});

const calls = (name: string) => `[${`${name}(),`.repeat(14)}]`;

const pair = (own: string, other: string) =>
  `import { ${other} } from "./${other}.fixture.ts";\nexport const ${own} = () => ${calls(other)};\n`;

test("helpers that call each other many times are read once each", () => {
  expect.hasAssertions();
  const { run } = lint({
    "apps/api/src/lib/one.fixture.ts": pair("one", "two"),
    "apps/api/src/lib/two.fixture.ts": pair("two", "one"),
    [API]: 'import { one } from "#/lib/one.fixture.ts";\nconst ALL = one();\n',
  });
  expect(run()).not.toContain(LOADING);
});

test("a browser test and app code may read the date while they load", () => {
  expect.hasAssertions();
  const { run } = lint({
    [SCREEN]: "const NOW = Date.now();\n",
    [HELPER]: "export const NOW = Date.now();\n",
    "apps/api/src/lib/started.ts": "export const NOW = Date.now();\n",
  });
  expect(run()).not.toContain(LOADING);
});

test("a test file without a clock reads no date", () => {
  expect.hasAssertions();
  const { found } = repaired('test("a", () => use(Date.now()));\n');
  expect(count(found, "set the clock with clock(at)")).toBe(1);
  expect(found).not.toContain(LOADING);
});

test("repairs empty lines, but not those of a text", () => {
  expect.hasAssertions();
  const { text, left } = repaired(`test("a", async () => {
  expect.hasAssertions();

  const text = \`one

two\`;

  expect(text).toBe(1);
});
`);
  expect(text).toBe(`test("a", async () => {
  expect.hasAssertions();
  const text = \`one

two\`;
  expect(text).toBe(1);
});
`);
  expect(left).toBe("");
});

function results(code: string) {
  const cwd = tree({
    "a.test.ts": `import { expect, test } from "vitest";\n${code}`,
  });
  const { stderr } = spawnSync(
    "bun",
    ["test", "./a.test.ts", "--reporter=junit", "--reporter-outfile=out.xml"],
    { cwd, encoding: "utf8" },
  );
  const xml = readFileSync(path.join(cwd, "out.xml"), "utf8");
  const parts = xml.matchAll(
    /<testcase name="[^"]*"|assertions="\d+"|<failure/gu,
  );
  const cases = Array.from(parts, ([part]) => part);
  return {
    cases,
    count: /\d+ expect\(\) calls/u.exec(stderr)?.[0],
  };
}

test("a repaired table prints the same names and gives the same values in Bun", () => {
  expect.hasAssertions();
  const rows = `["one", "", "ไทย", "${"a".repeat(60)}", 0, 1.5, 12, true, false]`;
  const text = ["%s", "%i", "%d", "a %s.b", "%sครั้ง", "none"]
    .map(
      (title) =>
        `test.each(${rows})("${title}", (value) => {\n  expect(${rows}).toContain(value);\n});\n`,
    )
    .join("");
  const { text: after } = repaired(text);
  expect(after).not.toMatch(/test\.each/u);
  const before = results(text);
  expect(
    before.cases.filter((part) => part.startsWith("<testcase")),
  ).toHaveLength(54);
  expect(before.cases).not.toContain("<failure");
  expect(results(after)).toStrictEqual(before);
});
