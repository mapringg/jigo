import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { tree } from "./tree.mjs";

const CONFIG = join(import.meta.dirname, "../tests/shape-only/oxlint.config.ts");
const API = "apps/api/src/routes/tags.test.ts";
const SCREEN = "apps/web/e2e/home/tags.test.ts";
const HELPER = "apps/web/e2e/home/tags.fixture.ts";

function lint(t, files) {
  const cwd = tree(t, {
    "apps/api/package.json": '{ "dependencies": { "hono": "1.0.0" } }',
    "apps/web/package.json": '{ "dependencies": { "@tanstack/react-router": "1.0.0" } }',
    ...files,
  });
  const run = (...args) => spawnSync("bun", ["lint", "--no-script", "--config", CONFIG, "-f", "unix", ...args], { cwd, encoding: "utf8" }).stdout;
  return { run, read: (file) => readFileSync(join(cwd, file), "utf8") };
}

function repaired(t, text, file = API) {
  const { run, read } = lint(t, { [file]: text });
  const found = run();
  run("--fix");
  return { found, left: run(), text: read(file) };
}

const bad = [
  ["a group", API, 'describe("tags", () => {});\ntest("a", () => {});\n', "Write the tests without describe"],
  ["a group in an end-to-end test", SCREEN, 'test.describe("Tags", () => {});\ntest("A", () => {});\n', "Write the tests without describe"],
  ["a clean-up after each test", API, 'afterEach(() => {});\ntest("a", () => {});\n', "Clean up in the fixture"],
  ["a clean-up after each end-to-end test", SCREEN, 'test.afterEach(() => {});\ntest("A", () => {});\n', "Clean up in the fixture"],
  ["a test under another name", API, 'import { test as it } from "#/lib/app.fixture.ts";\ntest("a", () => {});\n', "Use one test in each file"],
  ["a second test in the file", SCREEN, 'const signedOut = test.extend({});\ntest("A", () => {});\n', "Use one test in each file"],
  ["a short name for a response", API, 'test("a", async () => {\n  const { res } = await send();\n});\n', "Call an HTTP response response"],
  ["an answer called response", API, 'test("a", async () => {\n  schema.parse(response.body);\n});\n', "so call it answer"],
  ["a capital in an API test", API, 'test("Adds a tag", () => {});\n', "with a small letter"],
  ["a capital in a table of API tests", API, 'test.for(["a"])("Adds %s", (tag) => {});\n', "with a small letter"],
  ["a small letter in an end-to-end test", SCREEN, 'test("adds a tag", () => {});\n', "with a capital"],
  ["a check that something is hidden", SCREEN, 'test("A", async () => expect(dialog).toBeHidden());\n', "Use toHaveCount(0)"],
  ["a check that something is hidden, in a helper", HELPER, "export const isGone = async () => expect(dialog).toBeHidden();\n", "Use toHaveCount(0)"],
];

for (const [name, file, text, message] of bad)
  test(`refuses ${name}`, (t) => {
    const { found, left } = repaired(t, text, file);
    assert.ok(found.includes(message), found);
    assert.ok(left.includes(message), "a person must repair this");
  });

test("leaves good tests alone", (t) => {
  const { run } = lint(t, {
    [API]: `import { test } from "#/lib/app.fixture.ts";
test("LINE signs a person in", async ({ signIn }) => {
  expect.hasAssertions();
  const text = \`first

third\`;
  const response = await signIn().get("/tags");
  const answer = { status: response.status, body: await response.json() };
  expect(answer.body).toBe(text);
});
test("80% is allowed", async () => {
  expect.assertions(2);
  fake("GET https://a.test/", () => {
    expect(1).toBe(1);
  });
  expect(1).toBe(1);
});
test("checks each one", () => {
  expect.assertions(2);
  for (const tag of tags) {
    expect(tag).toBe("a");
  }
});
test.for([["a", "b"], []])("keeps the list %j", (tags) => {
  expect(tags).toBe(tags);
});
test.for([{ name: "none", tags: [] }])("counts $name", ({ tags }) => {
  expect(tags).toBe(tags);
});
`,
    [SCREEN]: `import { test } from "#e2e/shared/app.fixture.ts";
test("Tags leave the list", async ({ screen }) => {
  await expect(screen.getByRole("dialog")).toHaveCount(0);
  await expect(screen.getByRole("menu")).not.toBeVisible();
});
`,
  });
  assert.equal(run().trim(), "");
});

test("repairs a table, and keeps the values, the names and the fixtures", (t) => {
  const table = (text) => repaired(t, text).text;
  assert.equal(
    table('test.each([["none", 0, "a"], ["one", limit, "b"]])("with %s, answers %i", async (_, limit, tag = "c") => {\n  expect(limit).toBe(tag);\n});\n'),
    'test.for([{ name: "none", limit: 0, tag: "a" }, { name: "one", limit, tag: "b" }])("with $name, answers $limit", async ({ limit, tag = "c" }) => {\n  expect(limit).toBe(tag);\n});\n',
  );
  assert.equal(
    table('test.for<[string, id: Id]>([["a", 1]] as const)("%s", async ([_what, id], { user }) => user(id));\n'),
    'test.for<{ what: string; id: Id }>([{ what: "a", id: 1 }] as const)("$what", async ({ id }, { user }) => user(id));\n',
  );
  assert.equal(table('test.each(["a", "b"])("%s", (tag) => use(tag));\n'), 'test.for(["a", "b"])("%s", (tag) => use(tag));\n');
  assert.equal(table('test.each([["a"], ["b"]])("%s", (tag) => use(tag));\n'), 'test.for([["a"], ["b"]])("%s", ([tag]) => use(tag));\n');
  const screen = 'test.each([["Ada", 1]])("Counts %s", async (name, count, { app }) => app(name, count));\n';
  assert.equal(repaired(t, screen, SCREEN).text, 'test.for([{ name: "Ada", count: 1 }])("Counts $name", async ({ name, count }, { app }) => app(name, count));\n');
});

const unsure = [
  ["whose rows are written elsewhere", 'test.each(rows)("a $name", ({ name }) => use(name));\n'],
  ["whose name prints an object", 'test.each([["a", { b: 1 }]])("%s %j", (a, b) => use(a, b));\n'],
  ["whose type is written elsewhere", 'test.each<Row>([["a", 1]])("%s %i", (a, b) => use(a, b));\n'],
  ["that claims a type", 'test.each([["a", 1]] as Row[])("%s %i", (a, b) => use(a, b));\n'],
  ["with a row that spreads another", 'test.each([["a", ...more]])("%s", (a, b) => use(a, b));\n'],
  ["with an unused value that is used", 'test.each([["a", 1]])("%s", (_a, b) => use(_a, b));\n'],
  ["with a name that is taken twice", 'test.each([["a", 1]])("%s", (_name, name) => use(name));\n'],
  ["whose name prints a long text", `test.each([["${"a".repeat(41)}", 1]])("%s", (a, b) => use(a, b));\n`],
  ["whose name prints a value written elsewhere", 'test.each([[LIMIT, 1]])("%s", (a, b) => use(a, b));\n'],
  ["whose name runs on after a value", 'test.each([["a", 1]])("%s.id", (a, b) => use(a, b));\n'],
];

for (const [name, text] of unsure)
  test(`leaves to a person a table ${name}`, (t) => {
    const { found, text: after } = repaired(t, text);
    assert.match(found, /Write each row as an object|Use test\.for/);
    assert.equal(after, text);
  });

test("repairs empty lines, a count that proves nothing, and the name of a response", (t) => {
  const { text, left } = repaired(
    t,
    `test("a", async () => {
  expect.assertions(1);

  const text = \`one

two\`;

  expect(text).toBe(1);
});

test("b", async () => {
  const res = await send();
  await expect(res.json()).resolves.toBe(1);
});

test("c", async () => {
  const { res } = await send();
});
`,
  );
  assert.equal(
    text,
    `test("a", async () => {
  expect.hasAssertions();
  const text = \`one

two\`;
  expect(text).toBe(1);
});

test("b", async () => {
  const response = await send();
  await expect(response.json()).resolves.toBe(1);
});

test("c", async () => {
  const { res } = await send();
});
`,
  );
  assert.match(left, /Call an HTTP response response/);
});

test("does not rename a response when the new name is taken", (t) => {
  const taken = 'test("a", async () => {\n  const response = 1;\n  const res = await send(response);\n  await res.json();\n});\n';
  assert.equal(repaired(t, taken).text, taken);
  const both = 'test("a", async () => {\n  const res = await send();\n  each(async (answer) => answer.text());\n  await res.json();\n});\n';
  assert.equal(repaired(t, both).text, both);
  const short = 'test("a", async () => {\n  const answer = await send();\n  await answer.json();\n  use({ answer });\n});\n';
  assert.equal(repaired(t, short).text, short);
});
