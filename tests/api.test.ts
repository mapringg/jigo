import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-api-"));

afterAll(async () => rm(root, { recursive: true }));

const CONFIG = nodePath.join(
  import.meta.dirname,
  "shape-only/oxlint.config.ts",
);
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

async function reports(code: string, message: string) {
  const cwd = await project({ [LIB]: code });
  const found = await lint(cwd);
  expect(found.join("\n")).toContain(message);
  await expect(lint(cwd, "--fix")).resolves.toStrictEqual(found);
  await expect(read(cwd, LIB)).resolves.toBe(flat(code));
}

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
  await reports(`${ZOD}export const aSchema = ${schema};`, message);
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
  [
    "constants that build on each other",
    "const dayMs = 24 * 60 * 60_000;\nconst WEEK_MS = 7 * dayMs;\nexport const read = () => WEEK_MS;",
    "Name it DAY_MS, in this file and in every file that uses it",
  ],
])("reports %s, and changes nothing", async (...[, code, message]) => {
  expect.hasAssertions();
  await reports(code, message);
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
