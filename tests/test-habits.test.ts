import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "vitest";

import { tree } from "./tree.ts";

const CONFIG = path.join(import.meta.dirname, "./shape-only/oxlint.config.ts");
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
  ...["text", "blob", "bytes", "arrayBuffer", "formData"].map((read): Bad => [
    `a response called answer that is read with .${read}()`,
    SCREEN,
    `test("A", async () => {\n  const answer = await request.get("/sitemap-0.xml");\n  use(await answer.${read}());\n});\n`,
    "Call an HTTP response response",
  ]),
  [
    "a callback given by name",
    API,
    'test.each(["a"])("value %s", checks);\n',
    "Use test.for instead",
  ],
  [
    "test.each with lists of one value",
    API,
    'test.each([[1], [2]])("row %i", (n) => use(n));\n',
    "Write each value without the list around it",
  ],
  [
    "test.each with a list that spreads another",
    API,
    'test.each([[...tags]])("a", (row) => use(row));\n',
    "Write each row as an object",
  ],
  [
    "test.each with an empty list",
    API,
    'test.each([["a"], []])("a", (row) => use(row));\n',
    "Write each row as an object",
  ],
  [
    "test.each with lists and a test given by name",
    API,
    'test.each([[1, 2]])("a", checks);\n',
    "Write each row as an object",
  ],
  [
    "test.for that takes one value from lists of one",
    SCREEN,
    'test.for([["a"], ["b"]] as const)("Row %s", ([tag], { screen }) => screen(tag));\n',
    "Write each value without the list around it",
  ],
  [
    "test.for that takes one value from lists written elsewhere",
    API,
    'test.for(rows)("a", ([tag]) => use(tag));\n',
    "Write each value without the list around it",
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
    "a response made by Response.json()",
    API_HELPER,
    'export const answer = Response.json("abc");\nexport const text = await answer.text();\n',
    "Call an HTTP response response",
  ],
  [
    "a new response that is read as text",
    API_HELPER,
    'export const answer = new Response("abc");\nexport const text = await answer.text();\n',
    "Call an HTTP response response",
  ],
  ...[
    "(answer: Response)",
    "(answer: APIResponse)",
    "({ answer }: { answer: Response })",
  ].map((given): Bad => [
    `a response with a written type, ${given}`,
    HELPER,
    `export const read = ${given} => answer.text();\n`,
    "Call an HTTP response response",
  ]),
  [
    "a response called answer in a callback",
    API,
    'test("a", () => {\n  fetch("https://a.test/").then(async (answer) => answer.text());\n});\n',
    "Call an HTTP response response",
  ],
  ...[
    'const answer = (await app.request("/tags")) as Response;',
    'let answer;\n  answer = await app.request("/tags");',
    "const answer = await send();\n  const { status } = answer;",
    'let answer: Awaited<ReturnType<typeof get>>;\n  answer = await app.request("/tags");',
    "const answer = await route.fetch();",
  ].map((code): Bad => [
    `a text read after ${code}`,
    API,
    `test("a", async () => {\n  ${code}\n  use(await answer.text());\n});\n`,
    "Call an HTTP response response",
  ]),
  [
    "a table of objects written elsewhere",
    API,
    'test.each(objects)("adds $tag", ({ tag }, { app }) => app(tag));\n',
    "Use test.for instead",
  ],
  [
    "a text read from an answer that has a status",
    API,
    'test("a", async () => {\n  const answer = await send();\n  use(answer.status, await answer.text());\n});\n',
    "Call an HTTP response response",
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
    "with a row that is written elsewhere",
    'test.each(["a", LIMIT])("a %s", (tag) => use(tag));\n',
  ],
  [
    "with a row that spreads another",
    'test.each(["a", ...more])("a %s", (tag) => use(tag));\n',
  ],
  [
    "with null, which test.for prints as undefined",
    'test.each(["a", null])("%s", (tag) => use(tag));\n',
  ],
  [
    "with a list of one value",
    'test.each([["a"], ["b"]])("%s", (tag) => use(tag));\n',
  ],
  [
    "with a list beside a text",
    'test.each([["a"], "b"])("%s", (tag) => use(tag));\n',
  ],
  [
    "with two values in a row",
    'test.each([["a", 1]])("%s %i", (a, b) => use(a, b));\n',
  ],
  ["with a written type", 'test.each<Row>(["a"])("%s", (tag) => use(tag));\n'],
  [
    "whose name prints two values",
    'test.each(["a"])("%s %s", (tag) => use(tag));\n',
  ],
  [
    "whose name prints a value as JSON",
    'test.each(["a"])("%j", (tag) => use(tag));\n',
  ],
  ["whose name has a $", 'test.each(["a"])("$tag", (tag) => use(tag));\n'],
  [
    "whose name has a backslash",
    `${String.raw`test.each([1, 2])("escaped \x25i", (n) => use(n));`}\n`,
  ],
  [
    "whose name is a template",
    'test.each(["a"])(`${tag} %s`, (tag) => use(tag));\n',
  ],
  [
    "with a default value",
    'test.each(["a"])("%s", (a = expect(1).toBe(1)) => use(a));\n',
  ],
  [
    "whose test takes all values",
    'test.each(["a"])("%s", (...all) => use(all));\n',
  ],
  ["whose test takes no value", 'test.each(["a"])("%s", () => use(1));\n'],
  [
    "whose test is an ordinary function",
    'test.each(["a"])("%s", function (tag) {\n  use(arguments, tag);\n});\n',
  ],
  ["whose test is given by name", 'test.each(["a"])("value %s", checks);\n'],
];

test.each(unsure)("leaves to a person a table %s", (_name, text) => {
  expect.hasAssertions();
  const { found, text: after } = repaired(text);
  expect(found).toMatch(
    /Write each (?:row as an object|value without)|Use test\.for/u,
  );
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
function since(days: number, now = Date.now()) {
  return now - days;
}
const maker = () => () => Date.now();
function local() {
  const now = () => Date.now();
  return now();
}
const ring = (n: number) => (n > 0 ? pair(n) : 0);
const pair = (n: number) => [ring(n - 1), early()];
const f0 = () => 1;
const when = (at?: Date) => at ?? new Date();
const either = (at?: Date) => (at ? at : new Date());
function first(at?: Date) {
  if (at !== undefined) {
    return at;
  }
  return new Date();
}
const row = ({ at = new Date(), name = "a" }: Row = {}) => [at, name];
const strict = ({ at = new Date() }: Row) => at;
const seen = ({ readAt = new Date() }: Row = {}) => ({ readAt });
const known = (own: Row) => ({ readAt: own.readAt === undefined ? new Date() : own.readAt });
const none = (own: Row) => (own.readAt == null ? new Date() : own.readAt);
const ago = (days = 0) => (days ? new Date(Date.now() - days) : null);
const turned = (kind: string) => { let isNow = false; if (kind === "now") { isNow = true; } return isNow ? new Date() : null; };
const firstOf = (to?: Date, from?: Date) => to ?? from ?? new Date();
const loose = (own?: Row) => { const { at = new Date() } = own ?? {}; return at; };
const morning = () => ({ at: new Date() });
const made = (own: Row = {}) => ({ ...morning(), ...own });
const closed = (isClosed = false) => (isClosed ? new Date() : null);
const ended = ({ isEnded = true }: Row = {}) => ({ endedAt: isEnded ? new Date() : null });
const kept = (own: Row) => { const all = { at: new Date(), ...own }; return all; };
const over = (own: Row = {}) => ({ at: own.at ?? new Date() });
const mixed = (own: Row = {}) => ({ name: "a", at: new Date(), ...own });
const opened = (own: Row) => { const { at = new Date() } = own; return at; };
const renamed = ({ at }: Row) => ({ at: at ?? new Date() });
const toDate = (at?: string) => (typeof at === "undefined" ? new Date() : new Date(at));
const passed = (at?: Date) => when(at);
const later2 = (at?: Date) => { let now = at; now ??= new Date(); return now; };
function many(at: Date): Date;
function many(at?: Date) { return at instanceof Date ? at : new Date(); }
const nested = (at?: Date) => { const read = () => at?.getTime() ?? Date.now(); return read(); };
${Array.from({ length: 40 }, (_, n) => `const f${n + 1} = () => [f${n}(), f${n}()];\n`).join("")}`;

const atOnce = [
  "const NOW = Date.now();",
  "const NOW = new Date().getTime();",
  "export const NOW = { at: [Date()] };",
  "const NOW = early();",
  "const NOW = twice();",
  "const NOW = since(7);",
  "const NOW = later();",
  "const NOW = laterStill();",
  "const NOW = startOfDay();",
  "const NOW = local();",
  "const NOW = when();",
  "const NOW = either();",
  "const NOW = first();",
  "const NOW = row();",
  'const NOW = row({ name: "b" });',
  "const NOW = strict({});",
  "const NOW = firstOf();",
  "const NOW = firstOf(undefined, undefined);",
  "const NOW = loose();",
  "const NOW = seen();",
  "const NOW = known({});",
  "const NOW = none({ readAt: null });",
  "const NOW = none({});",
  "const NOW = ago(3);",
  'const NOW = turned("now");',
  "const NOW = made();",
  "const NOW = closed(true);",
  "const NOW = ended();",
  "const NOW = ended({ isEnded: true });",
  'const NOW = kept({ name: "a" });',
  "const NOW = over({ at: undefined });",
  "const NOW = over({ at: null });",
  'const NOW = over({ name: "b" });',
  'const NOW = mixed({ name: "b" });',
  'const NOW = opened({ name: "b" });',
  'const NOW = renamed({ name: "b" });',
  "const NOW = over();",
  "const NOW = mixed();",
  "const NOW = toDate();",
  "const NOW = Array.from({ length: 2 }, toDate);",
  "const NOW = passed();",
  "const NOW = when(undefined);",
  "const NOW = later2();",
  "const NOW = many();",
  "const NOW = nested();",
  "const NOW = await load().then(() => new Date());",
  "const NOW = { at: new Date(), ...FIXED };",
  "const NOW = await new Promise((resolve) => resolve(Date.now()));",
  "class Clock { public static at = Date.now(); }",
  "const NOW = ring(2);",
  "const NOW = pair(2);",
  "const NOW = (() => new Date())();",
  "const DAYS = [1, 2].map((day) => Date.now() - day);",
  "const DAYS = Array.from({ length: 2 }, early);",
  "beforeAll(() => use(Date.now()));",
  'test.for([{ at: Date.now() }])("a $at", ({ at }, { clock }) => clock(at));',
];

const inTime = [
  "const read = () => Date.now();",
  "const NOW = since(7, 0);",
  "const NOW = maker();",
  "const NOW = fixed();",
  "const NOW = prices();",
  "const DEEP = f40();",
  "const NOW = when(FIXED);",
  "const NOW = firstOf(FIXED);",
  "const NOW = firstOf(undefined, FIXED);",
  "const NOW = loose({ at: FIXED });",
  "const NOW = seen({ readAt: null });",
  "const NOW = known({ readAt: null });",
  "const NOW = none({ readAt: FIXED });",
  "const NOW = ago();",
  "const NOW = ago(0);",
  "const NOW = made({ at: FIXED });",
  "const NOW = closed();",
  "const NOW = closed(false);",
  "const NOW = ended({ isEnded: false });",
  "const NOW = kept({ at: FIXED });",
  "const NOW = over({ at: FIXED });",
  "const NOW = over(FIXED);",
  'const NOW = over({ ...FIXED, name: "b" });',
  "const NOW = mixed({ at: FIXED });",
  "const NOW = mixed(FIXED);",
  'const NOW = mixed({ ...FIXED, name: "b" });',
  "const NOW = opened({ at: FIXED });",
  "const NOW = opened(FIXED);",
  'const NOW = opened({ ...FIXED, name: "b" });',
  "const NOW = renamed({ at: FIXED });",
  "const NOW = renamed(FIXED);",
  'const NOW = renamed({ ...FIXED, name: "b" });',
  'const NOW = ["2026-01-01"].map(toDate);',
  "const NOW = passed(FIXED);",
  "const NOW = later2(FIXED);",
  "const NOW = many(FIXED);",
  "const NOW = nested(FIXED);",
  "const NOW = either(FIXED);",
  "const NOW = first(FIXED);",
  "const NOW = row({ at: FIXED });",
  "const NOW = row(FIXED);",
  "const NOW = strict({ at: FIXED });",
  "const NOW = lost();",
  "const DAYS = [maker].map((early) => early());",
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
      'import { today } from "./today.fixture.ts";\nexport const later = () => today();\nexport async function laterStill() {\n  return later();\n}\nexport const fixed = () => () => today();\n',
    "apps/api/src/lib/lost.fixture.ts":
      'import { lost } from "./found.fixture.ts";\nexport { lost };\n',
    "apps/api/src/lib/found.fixture.ts":
      'import { lost } from "./lost.fixture.ts";\nexport { lost };\n',
    "apps/api/src/lib/dates.ts":
      "const now = () => new Date();\nexport const startOfDay = () => now();\n",
    "apps/api/src/services/prices.ts":
      'import { startOfDay } from "#/lib/dates.ts";\nexport const prices = () => startOfDay();\n',
    "apps/api/src/lib/today.fixture.ts":
      "export const today = () => new Date();\n",
  };
  const header = `import { fixed, later, laterStill } from "#/lib/days.fixture.ts";\nimport { startOfDay } from "#/lib/dates.ts";\nimport { lost } from "#/lib/lost.fixture.ts";\nimport { prices } from "#/services/prices.ts";\n${DATES}`;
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
      .map((file) => `${file}:90`)
      .toSorted(),
  );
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

test("repairs empty lines, and the name of a response", () => {
  expect.hasAssertions();
  const { text, left } = repaired(`test("a", async () => {
  expect.hasAssertions();

  const text = \`one

two\`;

  expect(text).toBe(1);
});

test("b", async () => {
  const res = await client.tags.$get();
  await expect(res.json()).resolves.toBe(1);
});

test("c", async () => {
  const { res } = await send();
});
`);
  expect(text).toBe(`test("a", async () => {
  expect.hasAssertions();
  const text = \`one

two\`;
  expect(text).toBe(1);
});

test("b", async () => {
  const response = await client.tags.$get();
  await expect(response.json()).resolves.toBe(1);
});

test("c", async () => {
  const { res } = await send();
});
`);
  expect(left).toMatch(/Call an HTTP response response/u);
});

test("leaves every count to a person", () => {
  expect.hasAssertions();
  const text =
    'test("a", () => {\n  expect.assertions(1);\n  expect(1).toBe(1);\n});\n';
  const { left, text: after } = repaired(text);
  expect(left).toMatch(/write expect\.assertions\(n\) on the line after it/u);
  expect(after).toBe(text);
});

const names: [name: string, code: string][] = [
  [
    "when the new name is taken",
    "const response = 1;\n  const res = await client.$get(response);\n  await res.json();",
  ],
  [
    "when another name would clash",
    "const res = await client.$get();\n  each(async (answer) => answer.json());\n  await res.json();",
  ],
  [
    "when an object is made of it",
    "const answer = await client.$get();\n  await answer.json();\n  use({ answer });",
  ],
  [
    "when a type reads it",
    "const answer = await client.$get();\n  await answer.json();\n  use<typeof answer>();\n  use('answer');",
  ],
  [
    "when a place writes the name with an escape",
    'const answer = new Response("answer");\n  await expect(ans\\u0077er.text()).resolves.toHaveLength(6);',
  ],
  [
    "when a place writes the new name with an escape",
    'const answer = new Response("a");\n  use(resp\\u006fnse, await answer.text());',
  ],
  [
    "when nothing shows what it is",
    "const answer = await send();\n  await answer.json();",
  ],
];

test.each(names)("does not rename a response %s", (_name, body) => {
  expect.hasAssertions();
  const text = `test("a", async () => {\n  ${body}\n});\n`;
  const { left, text: after } = repaired(text);
  expect(left).toMatch(/Call an HTTP response response/u);
  expect(after).toBe(text);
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

const same: [name: string, text: string, result?: string][] = [
  [
    "a check in a loop that never runs",
    'const calls: number[] = [];\ntest("a", () => {\n  expect.assertions(2);\n  const check = expect(1);\n  calls.forEach((n) => check.toBe(n));\n\n  expect(1).toBe(1);\n});\n',
    "<failure",
  ],
  [
    "a list in the type of a table",
    'test.each<[string[], number]>([[["a"], 1]])("a", (list, n) => {\n  expect(list).toHaveLength(n);\n});\n',
  ],
  [
    "a value in brackets",
    'const val = "other";\nconst read = () => 0;\ntest.each([[(read(), val), 2]])("%s %i", (a, b) => {\n  expect([a, b]).toEqual(["other", 2]);\n});\n',
  ],
  [
    "a value that a row lacks",
    'test.for([[1, 2], [3]])("row %i", ([a, constructor]) => {\n  expect(constructor).toBe(a === 1 ? 2 : undefined);\n});\n',
  ],
  [
    "a $ in the name of a value",
    'test.each([[1, 2]])("a", (_$a, b) => {\n  expect(_$a + b).toBe(3);\n});\n',
  ],
  [
    "a backslash in the name",
    `${String.raw`test.each([[1, 2], [2, 3]])("escaped \x25i", (a, b) => {`}\n  expect(a + 1).toBe(b);\n});\n`,
  ],
  [
    "arguments",
    'test.each([[1, 2]])("a", function (a, b) {\n  expect([...arguments]).toEqual([a, b]);\n});\n',
  ],
  [
    "arguments of a table of one value",
    'test.each([1])("a", function (a) {\n  expect([...arguments]).toEqual([a]);\n});\n',
  ],
  [
    "the name of a function",
    'test.each([[() => 1, 2]])("a", (fn, n) => {\n  expect([fn.name, n]).toEqual(["", 2]);\n});\n',
  ],
  [
    "a name written with an escape",
    'test("a", async () => {\n  const answer = new Response("answer");\n  await expect(ans\\u0077er.text()).resolves.toHaveLength(6);\n});\n',
  ],
  [
    "an outer name written with an escape",
    'const response = 1;\ntest("a", async () => {\n  const answer = new Response("a");\n  await answer.text();\n  expect(resp\\u006fnse).toBe(1);\n});\n',
  ],
  [
    "a callback given by name",
    'const checks = (tag: string) => {\n  expect(tag).toBe("a");\n};\ntest.each(["a"])("value %s", checks);\n',
  ],
];

test.each(same)(
  "gives the same result before and after, with %s",
  (_name, text, result = "assertions") => {
    expect.hasAssertions();
    const before = results(text);
    expect(
      before.cases.some((part) => part.startsWith(result)),
      "the example must show its fault",
    ).toBe(true);
    expect(before.cases.includes("<failure")).toBe(result === "<failure");
    expect(results(repaired(text).text)).toStrictEqual(before);
  },
);

const inside = (name: string) =>
  `export async function read() {\n  const ${name} = await client.tags.$get();\n\n  return ${name}.json();\n}\n`;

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

test("renames a response in a helper, but nothing that the file exports, and leaves its other code alone", () => {
  expect.hasAssertions();
  const shared =
    'export const answer = await fetch("https://a.test/");\nexport const tags = await answer.json();\n';
  for (const file of [HELPER, API_HELPER]) {
    expect(repaired(inside("answer"), file).text).toBe(inside("response"));
    expect(repaired(shared, file).text).toBe(shared);
  }
});

test("does not hide an outer response behind the new name", () => {
  expect.hasAssertions();
  const text =
    'const response = { status: 200 };\ntest("a", async () => {\n  const res = await client.tags.$get();\n  await res.json();\n});\ntest("b", () => use(response));\n';
  expect(repaired(text).text).toBe(text);
});

test("does not rename an import, which would pick another export", () => {
  expect.hasAssertions();
  const text =
    'import { answer } from "#/lib/send.fixture.ts";\ntest("a", async () => {\n  await answer.json();\n});\n';
  expect(repaired(text).text).toBe(text);
});
