import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

import { rename } from "../src/repairs.ts";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-api-"));

afterAll(async () => rm(root, { recursive: true }));

const CONFIG = nodePath.join(
  import.meta.dirname,
  "shape-only/oxlint.config.ts",
);
const MODULES = nodePath.join(import.meta.dirname, "../node_modules");
const REPAIRS = nodePath.join(import.meta.dirname, "../src/repairs.ts");
const LIB = "apps/api/src/lib/part.ts";
const ZOD = 'import { z } from "zod";\n';

async function project(files: Record<string, string>) {
  const folder = nodePath.join(root, crypto.randomUUID());
  const all = {
    "bunfig.toml": `[lint]\nconfig = "${CONFIG}"\n`,
    "apps/web/package.json":
      '{ "dependencies": { "@tanstack/react-router": "1.0.0" } }',
    "apps/api/package.json":
      '{ "dependencies": { "hono": "1.0.0" }, "imports": { "#/*": "./src/*" } }',
    ...files,
  };
  await Promise.all(
    Object.entries(all).map(async ([path, text]) =>
      Bun.write(nodePath.join(folder, path), text),
    ),
  );
  await symlink(MODULES, nodePath.join(folder, "node_modules"));
  return folder;
}

async function lint(cwd: string, ...args: string[]) {
  const text = await Bun.$`${process.execPath} lint -f unix ${args} apps`
    .cwd(cwd)
    .quiet()
    .nothrow()
    .text();
  return text.split("\n").filter((line) => line.includes("jigo(api)"));
}

const flat = (text: string) => text.replaceAll(/\s+/gu, " ").trim();
const read = async (cwd: string, path: string) =>
  flat(await Bun.file(nodePath.join(cwd, path)).text());

async function repaired(files: Record<string, string>) {
  const cwd = await project(files);
  const found = await lint(cwd);
  await lint(cwd, "--fix");
  await lint(cwd, "--fix");
  await lint(cwd, "--fix");
  const left = await lint(cwd);
  return { cwd, found: found.join("\n"), count: found.length, left };
}

test("repairs constants that build on each other", async () => {
  expect.hasAssertions();
  const { cwd, found, left } = await repaired({
    [LIB]:
      'const dayMs = 24 * 60 * 60_000;\nconst weekMs = 7 * dayMs;\nconst names = new Set(["a"]);\nexport const read = (dayMs: number) => ({ dayMs, weekMs, names });',
  });
  expect(found).toContain("Name it DAY_MS");
  expect(left).toStrictEqual([]);
  await expect(read(cwd, LIB)).resolves.toBe(
    'const DAY_MS = 24 * 60 * 60_000; const WEEK_MS = 7 * DAY_MS; const NAMES = new Set(["a"]); export const read = (dayMs: number) => ({ dayMs, weekMs: WEEK_MS, names: NAMES });',
  );
});

const NAME_ERROR = 'Write public override name = "X"';
const CHECK_LIST = "Write each check as a method";
const SMALL_LETTER = "Start a log text with a small letter";

test.each([
  ["z.optional(z.string())", "Write schema.optional(...)"],
  ['z._default(z.string(), "")', "Write schema.default(...)"],
  ["z.string().check(z.trim(), z.minLength(1))", CHECK_LIST],
  [
    "z.string().transform(clean).check(z.minLength(2))",
    "After .transform(...), write .pipe(z.string().min(1))",
  ],
  ["z.date().check(z.gte(start))", "z.date() has min and max, not gte and lte"],
  ["z.gte(1)", "Write z.gte(...) as a method of the schema, if it has one"],
  ["z.number().int()", "Write z.int()"],
  ["z.number().min(1).int()", "Write z.int()"],
])("reports the schema %s", async (schema, message) => {
  expect.hasAssertions();
  const bad = `${ZOD}export const aSchema = ${schema};`;
  const { cwd, found, count, left } = await repaired({ [LIB]: bad });
  expect(found).toContain(message);
  expect(left).toHaveLength(count);
  await expect(read(cwd, LIB)).resolves.toBe(bad.replaceAll("\n", " "));
});

test.each([
  [
    "a schema from zod/v4",
    'import { z } from "zod/v4";\nexport const aSchema = z.optional(z.string());',
    "Write schema.optional(...)",
  ],
  [
    "catch under another name",
    'import { catch as withFallback, z } from "zod";\nexport const aSchema = withFallback(z.string(), "");',
    "Do not import catch from zod",
  ],
  ["an exported constant", "export const pageSize = 10;", "Name it PAGE_SIZE"],
  [
    "a constant whose new name is taken",
    "const json = { a: 1 };\nconst PORT = 1;\nconst port = 2;\nexport const read = () => [json, PORT, port];",
    "which is taken here",
  ],
  [
    "a constant that is exported in a list",
    "const pageSize = 10;\nexport { pageSize };",
    "Name it PAGE_SIZE",
  ],
  [
    "a constant, when a local name has the new name",
    "const pageSize = 10;\nexport const read = (PAGE_SIZE: number) => PAGE_SIZE + pageSize;",
    "which is taken here",
  ],
  [
    "a log text with a capital and a full stop",
    'log.warn("A read failed.", { error });',
    SMALL_LETTER,
  ],
  [
    "a log text that starts with a name of two words",
    'log.warn("Post Analysis lookups are full");',
    "Put a word in front of any other name",
  ],
  [
    "a log text with a value in it",
    `log.warn(\`\${name} failed\`, { error });`,
    "put what changes in the fields",
  ],
  [
    "a value of the request read with get",
    'export const read = factory.defineHandler((c) => c.get("user")!.name);',
    "Write c.var.user",
  ],
  [
    "a value of the request with a hyphen in its name",
    'export const read = factory.defineHandler((c) => c.get("user-id"));',
    'Write c.var["user-id"]',
  ],
  [
    "an error that sets its name in the constructor",
    'export class PartError extends Error { public constructor() { super("a"); this.name = "PartError"; } }',
    NAME_ERROR,
  ],
])("refuses %s, and leaves it to a person", async (...[, bad, message]) => {
  expect.hasAssertions();
  const { cwd, found, count, left } = await repaired({ [LIB]: bad });
  expect(found).toContain(message);
  expect(left).toHaveLength(count);
  await expect(read(cwd, LIB)).resolves.toBe(flat(bad));
});

async function resultOf(cwd: string) {
  const code = `const { result } = await import("./${LIB}"); console.log(JSON.stringify(await result()));`;
  return Bun.$`${process.execPath} -e ${code}`.cwd(cwd).quiet().text();
}

const HONO =
  'import { Hono } from "hono";\nimport { createFactory } from "hono/factory";\nconst helpers = createFactory();\nconst factory = { defineHandler: helpers.createHandlers };\n';

test.each([
  [
    "a comma expression as a default",
    `${ZOD}let calls = 0;\nexport const result = () => z._default(z.string(), (calls++, "ok")).parse(undefined);`,
    '"ok"',
  ],
  [
    "two constants with the same new name",
    "const userId = 1;\nconst userID = 2;\nexport const result = () => [userId, userID];",
    "[1,2]",
  ],
  [
    "an exported constant beside one with the same new name",
    'import { userID } from "./other.ts";\nexport const userId = 1;\nexport const result = () => [userId, userID];',
    "[1,2]",
  ],
  [
    "a schema from zod/v4/mini",
    `${ZOD}import { small } from "./small.ts";\nexport const result = () => z.optional(small).parse("a");`,
    '"a"',
  ],
  [
    "a schema from a later import of zod/mini",
    `${ZOD}const mini = await import("zod/mini");\nconst small = mini.string();\nexport const result = () => z._default(small, "b").parse(undefined);`,
    '"b"',
  ],
  [
    "a name that an error adds to",
    'class PartError extends Error { public constructor() { super("a"); this.name += "Bad"; } }\nexport const result = () => new PartError().name;',
    '"ErrorBad"',
  ],
  [
    "a name that an error sets inside a condition",
    'class PartError extends Error { public constructor() { super("a"); if (this.name = "IfError") { this.message = "ran"; } } }\nexport const result = () => new PartError().message;',
    '"ran"',
  ],
  [
    "a name that an error sets after it was read",
    'class PartError extends Error { public old = ""; public constructor() { super("a"); this.old = this.toString(); this.name = "PartError"; } }\nexport const result = () => new PartError().old;',
    '"Error: a"',
  ],
  [
    "get on something that is no request",
    'const store = { use: (read: (c: Map<string, string>) => unknown) => read(new Map([["user", "A"]])) };\nexport const result = () => store.use((c) => c.get("user"));',
    '"A"',
  ],
  [
    "a value of the request with a name that every object has",
    `${HONO}const app = new Hono().get("/", ...factory.defineHandler((c) => c.json([typeof c.get("constructor")])));\nexport const result = async () => (await app.request("/")).json();`,
    '["undefined"]',
  ],
  ...[
    'c.get("who")()',
    'c.get("who")!()',
    '(c.get("who") as () => string)()',
  ].map((call): [string, string, string] => [
    `a function of the request that uses this: ${call}`,
    `${HONO}const app = new Hono().get("/", ...factory.defineHandler((c) => { c.set("who", function (this: unknown) { return typeof this; }); return c.json([${call}]); }));\nexport const result = async () => (await app.request("/")).json();`,
    '["undefined"]',
  ]),
  [
    "a method of the request with a computed name",
    `${HONO}const get = "text";\nconst app = new Hono().get("/", ...factory.defineHandler((c) => c[get]("user")));\nexport const result = async () => (await app.request("/")).text();`,
    '"user"',
  ],
  [
    "a constant with the name __proto__",
    'const __proto__ = { key: "a" };\nexport const result = () => ({ __proto__ });',
    '{"__proto__":{"key":"a"}}',
  ],
  [
    "a parameter that hides the request",
    `${HONO}const app = new Hono().get("/", ...factory.defineHandler((c) => c.json([new Map([["a", 1]])].map((c) => c.get("a")))));\nexport const result = async () => (await app.request("/")).json();`,
    "[1]",
  ],
  [
    "a value of the request",
    `${HONO}const app = new Hono().get("/", ...factory.defineHandler((c) => { c.set("user", "A"); return c.json([c.get("user"), c.get("none") ?? 0]); }));\nexport const result = async () => (await app.request("/")).json();`,
    '["A",0]',
  ],
  [
    "log texts that other code compares",
    'const log = { warn: (words: string) => words };\nexport const result = () => [log.warn("Timeout.").includes("Timeout"), log.warn("Failed: no session").startsWith("Failed")];',
    "[true,true]",
  ],
  [
    "a parameter with the name z",
    `${ZOD}const text = z.string();\nconst own = { pipe: (_: unknown, run: (words: string) => number) => run("abc"), transform: (run: (words: string) => number) => (words: string) => run(words) + 1 };\nexport const result = () => ((z: typeof own) => z.pipe(text, z.transform((words) => words.length)))(own);`,
    "4",
  ],
  [
    "a check on a schema in parentheses",
    `${ZOD}export const result = () => (z.string()).check(z.minLength(1)).safeParse("").success;`,
    "false",
  ],
])("gives the same result with %s", async (...[, bad, result]) => {
  expect.hasAssertions();
  const files = {
    [LIB]: bad,
    "apps/api/src/lib/other.ts": "export const userID = 2;",
    "apps/api/src/lib/small.ts":
      'import { z } from "zod/v4/mini";\nexport const small = z.string();',
  };
  const before = await resultOf(await project(files));
  const { cwd } = await repaired(files);
  expect(before.trim()).toBe(result);
  await expect(resultOf(cwd)).resolves.toBe(before);
});

test("leaves correct code alone", async () => {
  expect.hasAssertions();
  const cwd = await project({
    [LIB]: `${ZOD}
export const LIMITS = { rows: 10 };
const state = { count: 0 };
const queue = ["first"];
const _HIDDEN = 5;
const waiting = new Map();
const isOpen = true;
const total = LIMITS.rows * 2;
const names = Object.keys(LIMITS);
export const aSchema = z.array(z.string().min(1).optional()).check(noDoubles);
export const portSchema = z.coerce.number().int();
export const reader = { read: () => queue };
export function next(headers: Headers) {
  const text = "inside a function";
  state.count += _HIDDEN;
  queue.push(headers.get("accept") ?? text);
  waiting.set(total, names);
  log.warn("LINE did not answer", { isOpen });
  log.warn("MongoDB did not answer");
  log.warn("Mandrill did not answer");
  log.warn("Redis failed");
  log.warn("X-Request-Id is missing");
  log.warn("I/O failed");
  log.warn(isOpen ? "open" : "closed");
  return address.check(text, "ipv6");
}
export const third = (c: Map<number, string>) => c.get(3);
export const called = factory.defineHandler((c) => [c.get("a")(), c.get("a")!(), (c.get("a") as Run)(), c.get("a")?.(), c[get]("a"), c.get("constructor")]);
export class BaseError extends Error { public constructor() { super("a"); this.name = new.target.name; } }
export class NamedError extends Error { public constructor(name: string) { super("a"); this.name = name; } }
export class MaybeError extends Error { public constructor(isOld: boolean) { super("a"); if (isOld) { this.name = "OldError"; } } }
export class PlainError { public name; public constructor() { this.name = "PlainError"; } }
`,
    "apps/api/src/lib/small.ts":
      'import { z } from "zod/mini";\nexport const aSchema = z.optional(z.string().check(z.minLength(1)));\n',
    "apps/api/src/middleware/public-routes.ts":
      'export const publicRoutes = ["/health"];\n',
    "apps/web/src/lib/part.ts":
      'const pageSize = 10;\nexport const read = (c: Page) => c.get("a", pageSize);\n',
  });
  await expect(lint(cwd)).resolves.toStrictEqual([]);
});

test("leaves the name of a class that is no error, and a local function with the name of an import", async () => {
  expect.hasAssertions();
  const cwd = await project({
    [LIB]: `import { catch as fallback, z } from "zod";
export class Part extends Base { public constructor() { super(); this.name = "part"; } }
export const aSchema = z.string();
export const read = (fallback: (a: string, b: string) => string) => fallback("a", "b");
`,
  });
  const found = await lint(cwd);
  expect(found).toHaveLength(1);
  expect(found[0]).toContain("Do not import catch from zod");
});

test("refuses a constant that is written with an escape", async () => {
  expect.hasAssertions();
  const bad = String.raw`const answer = 5; export const read = () => ans\u0077er + 1;`;
  const { cwd, found, left } = await repaired({ [LIB]: bad });
  expect(found).toContain("Name it ANSWER");
  expect(left).toHaveLength(1);
  await expect(read(cwd, LIB)).resolves.toBe(bad);
});

test("a new name never sets a prototype", () => {
  expect.hasAssertions();
  const text = "({ __proto__ })";
  const node = {
    type: "Identifier",
    range: [3, 12] satisfies [number, number],
  };
  const parent = { ...node, type: "Property", shorthand: true };
  const references = [{ identifier: { ...node, parent } }];
  const source = {
    text,
    getText: () => text,
    getDeclaredVariables: () => [],
    scopeManager: { globalScope: null },
  };
  expect(
    rename(source, { name: "__proto__", defs: [], references }, "PART"),
  ).toStrictEqual([[[3, 12], '["__proto__"]: PART']]);
});

test.each([
  [
    "after the directives",
    '"use client";\n"use strict";\nexport const a = 1;\n',
    '"use client"; "use strict"; import { use } from "react"; export const a = 1;',
  ],
  [
    "at the top without a directive",
    "export const a = 1;\n",
    'import { use } from "react"; export const a = 1;',
  ],
  [
    "before the first import",
    '"use client";\nimport { b } from "./b.ts";\n',
    '"use client"; import { use } from "react"; import { b } from "./b.ts";',
  ],
])("puts a new import %s", async (...[, before, after]) => {
  expect.hasAssertions();
  const plugin = `import { addImport } from "${REPAIRS}";
export default { meta: { name: "part" }, rules: { add: { meta: { fixable: "code" }, create: ({ sourceCode, report }) => ({
  Program: (node) => {
    if (!sourceCode.text.includes("react")) {
      report({ node, message: "add", fix: (fixer) => addImport(node, { from: "react", names: ["use"], kind: "value" }).map((edit) => fixer.replaceTextRange(...edit)) });
    }
  },
}) } } };`;
  const cwd = await project({
    [LIB]: before,
    "plugin.ts": plugin,
    "oxlint.config.ts":
      'export default { categories: { correctness: "off" }, jsPlugins: ["./plugin.ts"], rules: { "part/add": "error" } };',
  });
  await Bun.$`${process.execPath} lint --config oxlint.config.ts --fix apps`
    .cwd(cwd)
    .quiet()
    .nothrow();
  await expect(read(cwd, LIB)).resolves.toBe(after);
});

test("jigo fix says when its repairs did not finish", async () => {
  expect.hasAssertions();
  const steps = Array.from(
    { length: 30 },
    (_, at) => `const step${at + 1} = step${at} + 1;`,
  );
  const cwd = await project({
    "package.json": '{ "name": "shop", "type": "module" }',
    [LIB]: `const step0 = 0;\n${steps.join("\n")}\nexport const read = () => step30;\n`,
  });
  const cli = nodePath.join(import.meta.dirname, "../src/cli.ts");
  await Bun.$`git init -q`.cwd(cwd);
  const { exitCode, stderr } = await Bun.$`${process.execPath} ${cli} fix`
    .cwd(cwd)
    .quiet()
    .nothrow();
  expect(exitCode).toBe(1);
  expect(stderr.toString()).toContain("did not finish in 20 rounds");
}, 60_000);
