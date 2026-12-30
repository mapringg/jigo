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
const API_HELPER = "apps/api/src/lib/tags.fixture.ts";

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
  ["a group with set-up of its own", API, 'describe("a", () => {\n  test.override({ plan: "free" });\n  test("a", () => {});\n});\n', "go in a file of their own"],
  ["a table with a time limit", API, 'test("a", () => {}, 1000);\ntest.each(rows)("a", (row) => use(row), 1000);\n', "Use test.for instead"],
  ["a group for each row", API, 'describe.each(["a"])("%s", () => {});\ntest("a", () => {});\n', "Write the tests without describe"],
  ["a group under another name", API, 'import { describe as group } from "vitest";\ntest("a", () => {});\n', "Write the tests without describe"],
  ["a clean-up after each test", API, 'afterEach(() => {});\ntest("a", () => {});\n', "Clean up in the fixture"],
  ["a clean-up after each end-to-end test", SCREEN, 'test.afterEach(() => {});\ntest("A", () => {});\n', "after its call to provide"],
  ["a test under another name", API, 'import { test as it } from "#/lib/app.fixture.ts";\ntest("a", () => {});\n', "Use one test in each file"],
  ["a second test in the file", SCREEN, 'const signedOut = test.extend({});\ntest("A", () => {});\n', "Use one test in each file"],
  ["a short name for a response", API, 'test("a", async () => {\n  const { res } = await send();\n});\n', "Call an HTTP response response"],
  ["an answer called response", API, 'test("a", async () => {\n  use(parseJson(schema, response.body));\n});\n', "so call it answer"],
  ["a capital in an API test", API, 'test("Adds a tag", () => {});\n', "with a small letter"],
  ["a capital in a table of API tests", API, 'test.for(["a"])("Adds %s", (tag) => {});\n', "with a small letter"],
  ["a small letter in an end-to-end test", SCREEN, 'test("adds a tag", () => {});\n', "with a capital"],
  ["a check that something is hidden", SCREEN, 'test("A", async () => expect(dialog).toBeHidden());\n', "Use toHaveCount(0)"],
  ["a check that something is not hidden", SCREEN, 'test("A", async () => expect(dialog).not.toBeHidden());\n', "Use toBeVisible()"],
  ...["text", "blob", "bytes", "arrayBuffer", "formData"].map((read) => [`a response called answer that is read with .${read}()`, SCREEN, `test("A", async () => {\n  const answer = await request.get("/sitemap-0.xml");\n  use(await answer.${read}());\n});\n`, "Call an HTTP response response"]),
  ["a response called answer in a callback", API, 'test("a", () => {\n  send().then(async (answer) => answer.text());\n});\n', "Call an HTTP response response"],
  ...[HELPER, API_HELPER].flatMap((file) => [
    [`a response called answer, in ${file}`, file, "export async function read(request) {\n  const answer = await request.get('/tags');\n  return answer.json();\n}\n", "Call an HTTP response response"],
    [`a response called res, in ${file}`, file, "export const statusOf = (res) => res.status;\n", "Call an HTTP response response"],
    [`an answer called response, in ${file}`, file, "export const read = (response) => parseJson(schema, response.body);\n", "so call it answer"],
  ]),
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
test("reads a page, and a file from a response", async () => {
  expect.hasAssertions();
  const page = await request.get("/sitemap-0.xml");
  const answer = await page.blob();
  expect([await page.text(), await answer.text()]).toBe(1);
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
    table('test.each([["none", 0, "a"], ["one", LIMIT, "b"]])("with %s it answers", async (_, limit, tag) => {\n  expect(limit).toBe(tag);\n});\n'),
    'test.for([{ name: "none", limit: 0, tag: "a" }, { name: "one", limit: LIMIT, tag: "b" }])("with $name it answers", async ({ limit, tag }) => {\n  expect(limit).toBe(tag);\n});\n',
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
  ["with a check in an unused value", 'test.each([["a", 1]])("%s", (a, _b = expect(1).toBe(1)) => use(a));\n'],
  ["of one value with a check in it", 'test.each([["a"]])("%s", (a = expect(1).toBe(1)) => use(a));\n'],
  ["whose test takes all values", 'test.each(["a"])("%s", (...all) => use(all));\n'],
  ["whose name has a full stop after a value", 'test.each([["a", 1]])("refuses %s. It answers %i", (a, b) => use(a, b));\n'],
  ["whose name has a Thai letter after a value", 'test.each([["a", 1]])("ปฏิเสธ %sครั้งที่ %i", (a, b) => use(a, b));\n'],
  ["whose name has two values side by side", 'test.each([["a", 1]])("a %s%i", (a, b) => use(a, b));\n'],
  ["with a list beside a text", 'test.each([["a"], "b"])("%s", (tag) => use(tag));\n'],
  ["whose name rounds a number", 'test.for([[1.2, 1], [1.4, 2]])("a %i", ([id, n]) => use(id, n));\n'],
  ["whose name counts with a text", `test.each([["${"a".repeat(45)}1", 1], ["${"a".repeat(45)}2", 1]])("a %i", (a, b) => use(a, b));\n`],
  ["whose name counts with a value written elsewhere", 'test.each([[LIMIT, 1]])("a %i", (a, b) => use(a, b));\n'],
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
  const res = await client.tags.$get();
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
  const response = await client.tags.$get();
  await expect(response.json()).resolves.toBe(1);
});

test("c", async () => {
  const { res } = await send();
});
`,
  );
  assert.match(left, /Call an HTTP response response/);
});

const kept = [
  ["a helper that may check", 'import { expect, test } from "vitest";\nimport { check } from "#/lib/check.ts";\ntest("a", () => {\n  expect.assertions(1);\n  expect(1).toBe(1);\n  check();\n});\n'],
  ["a function in the file that checks", 'function check() {\n  expect(2).toBe(2);\n}\ntest("a", () => {\n  expect.assertions(1);\n  expect(1).toBe(1);\n  check();\n});\n'],
  ["a helper that is given expect", 'test("a", () => {\n  expect.assertions(1);\n  check(expect);\n});\n'],
  ...["&&=", "||=", "??="].map((sign) => [`a check after ${sign}`, `test("a", () => {\n  expect.assertions(1);\n  tag ${sign} expect(1).toBe(1);\n});\n`]),
  ["a check in a default value", 'test("a", () => {\n  expect.assertions(1);\n  const { a = expect(1).toBe(1) } = tag;\n  use(a);\n});\n'],
  ["a check in a loop", 'test("a", () => {\n  expect.assertions(1);\n  for (const tag of tags) {\n    expect(tag).toBe(1);\n  }\n});\n'],
  ["a check in a condition", 'test("a", () => {\n  expect.assertions(1);\n  if (tag) {\n    expect(tag).toBe(1);\n  }\n});\n'],
  ["a check in a catch", 'test("a", async () => {\n  expect.assertions(1);\n  try {\n    await send();\n  } catch (error) {\n    expect(error).toBe(1);\n  }\n});\n'],
  ["a check in a fake", 'test("a", async () => {\n  expect.assertions(1);\n  fake("GET https://a.test/", () => {\n    expect(1).toBe(1);\n  });\n});\n'],
  ["another number of checks", 'test("a", () => {\n  expect.assertions(2);\n  expect(1).toBe(1);\n});\n'],
];

for (const [name, text] of kept)
  test(`leaves to a person a count with ${name}`, (t) => {
    const { left, text: after } = repaired(t, text);
    assert.match(left, /write expect\.assertions\(n\) on the line after it/);
    assert.equal(after, text);
  });

const names = [
  ["when the new name is taken", "const response = 1;\n  const res = await client.$get(response);\n  await res.json();"],
  ["when another name would clash", "const res = await client.$get();\n  each(async (answer) => answer.json());\n  await res.json();"],
  ["when an object is made of it", "const answer = await client.$get();\n  await answer.json();\n  use({ answer });"],
  ["when a type reads it", "const answer = await client.$get();\n  await answer.json();\n  use<typeof answer>();\n  use('answer');"],
  ["when nothing shows what it is", "const answer = await send();\n  await answer.json();"],
];

for (const [name, body] of names)
  test(`does not rename a response ${name}`, (t) => {
    const text = `test("a", async () => {\n  ${body}\n});\n`;
    const { left, text: after } = repaired(t, text);
    assert.match(left, /Call an HTTP response response/);
    assert.equal(after, text);
  });

test("repairs a test with a time limit", (t) => {
  assert.equal(
    repaired(t, 'test.each([["a", 1]])("%s", (a, b) => {\n  use(a);\n\n  use(b);\n}, 1000);\n').text,
    'test.for([{ a: "a", b: 1 }])("$a", ({ a, b }) => {\n  use(a);\n  use(b);\n}, 1000);\n',
  );
});

test("a repaired name prints the same in Bun", (t) => {
  const text = [" ", ",", ":", "!", "?", ")", "'", "/", "-", ""].map((after) => `test.each([["one", 2], ["x", -3]])("a %s${after}", (_a, _b) => {});\ntest.each([["one", 2]])("b %s${after} %i", (_a, _b) => {});\n`).join("");
  const { text: after } = repaired(t, text);
  assert.doesNotMatch(after, /test\.each/);
  const titles = (code) => {
    const cwd = tree(t, { "a.test.ts": `import { test } from "vitest";\n${code}` });
    const { status, stderr } = spawnSync("bun", ["test", "./a.test.ts", "--reporter=junit", "--reporter-outfile=out.xml"], { cwd, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    return readFileSync(join(cwd, "out.xml"), "utf8").match(/testcase name="[^"]*"/g);
  };
  assert.deepEqual(titles(after), titles(text));
});

test("renames a response in a helper, but nothing that the file exports, and leaves its other code alone", (t) => {
  const inside = (name) => `export async function read() {\n  const ${name} = await client.tags.$get();\n\n  return ${name}.json();\n}\n`;
  const shared = 'export const answer = await fetch("https://a.test/");\nexport const tags = await answer.json();\n';
  for (const file of [HELPER, API_HELPER]) {
    assert.equal(repaired(t, inside("answer"), file).text, inside("response"));
    assert.equal(repaired(t, shared, file).text, shared);
  }
});

test("does not rename an import, which would pick another export", (t) => {
  const text = 'import { answer } from "#/lib/send.fixture.ts";\ntest("a", async () => {\n  await answer.json();\n});\n';
  assert.equal(repaired(t, text).text, text);
});
