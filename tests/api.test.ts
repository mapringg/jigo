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

const PLAN = nodePath.join(import.meta.dirname, "../src/repair-plan.ts");

async function planned(cwd: string) {
  const code = `const { makePlan } = await import("${PLAN}"); const files = await Array.fromAsync(new Bun.Glob("**/*").scan()); await Bun.write("plan.json", JSON.stringify(makePlan(files)));`;
  await Bun.$`${process.execPath} -e ${code}`.cwd(cwd).quiet();
}

async function lint(cwd: string, ...args: string[]) {
  const text = await Bun.$`${process.execPath} lint -f unix ${args}`
    .env({ ...process.env, JIGO_PLAN: nodePath.join(cwd, "plan.json") })
    .cwd(cwd)
    .quiet()
    .nothrow()
    .text();
  return text
    .split("\n")
    .filter((line) => /jigo\((?:api|import)\)/u.test(line));
}

const flat = (text: string) => text.replaceAll(/\s+/gu, " ").trim();
const read = async (cwd: string, path: string) =>
  flat(await Bun.file(nodePath.join(cwd, path)).text());

async function repaired(files: Record<string, string>) {
  const cwd = await project(files);
  await planned(cwd);
  const found = await lint(cwd);
  await lint(cwd, "--fix");
  await lint(cwd, "--fix");
  await lint(cwd, "--fix");
  const left = await lint(cwd);
  return { cwd, found, left };
}

test.each([
  [
    "zod functions around a schema",
    `${ZOD}export const aSchema = z.optional(z._default(z.nullable(z.string()), ""));`,
    `${ZOD}export const aSchema = z.string().nullable().default("").optional();`,
    "Write schema.optional(...)",
  ],
  [
    "a pipe into a transform",
    `${ZOD}export const aSchema = z.pipe(z.string(), z.transform((text) => text.length));`,
    `${ZOD}export const aSchema = z.string().transform((text) => text.length);`,
    "Write schema.pipe(...)",
  ],
  [
    "checks in a list",
    `${ZOD}export const aSchema = z.string().check(z.trim(), z.minLength(1, "Empty"), z.refine(isName));`,
    `${ZOD}export const aSchema = z.string().trim().min(1, "Empty").refine(isName);`,
    "Write each check as a method",
  ],
  [
    "catch under another name",
    'import { catch as withFallback, z } from "zod";\nexport const aSchema = withFallback(z.array(withFallback(z.string(), "")), []);',
    `${ZOD}export const aSchema = z.array(z.string().catch("")).catch([]);`,
    "Write schema.catch(...)",
  ],
  [
    "a whole number in two steps",
    `${ZOD}export const aSchema = z.number().int().min(1);`,
    `${ZOD}export const aSchema = z.int().min(1);`,
    "Write z.int()",
  ],
  [
    "checks of a number that a text becomes",
    `${ZOD}export const aSchema = z.coerce.number().check(z.gte(1), z.lte(9));\nexport const bSchema = z.date().check(z.refine(isPast));`,
    `${ZOD}export const aSchema = z.coerce.number().gte(1).lte(9); export const bSchema = z.date().refine(isPast);`,
    "Write each check as a method",
  ],
  [
    "a value of the request read with get",
    'import type { Context } from "hono";\nexport const read = (c: Context) => c.get("user");',
    'import type { Context } from "hono"; export const read = (c: Context) => c.var.user;',
    "Write c.var.user",
  ],
  [
    "constants that build on each other",
    'const dayMs = 24 * 60 * 60_000;\nconst weekMs = 7 * dayMs;\nconst names = new Set(["a"]);\nexport const read = (dayMs: number) => ({ dayMs, weekMs, names });',
    'const DAY_MS = 24 * 60 * 60_000; const WEEK_MS = 7 * DAY_MS; const NAMES = new Set(["a"]); export const read = (dayMs: number) => ({ dayMs, weekMs: WEEK_MS, names: NAMES });',
    "Name it DAY_MS",
  ],
  [
    "a log text with a capital and a full stop",
    'log.warn("A read failed.", { error });',
    'log.warn("a read failed", { error });',
    "Start a log text with a small letter",
  ],
  [
    "a log text with an article before a name",
    'log.warn("The LINE message failed");',
    'log.warn("the LINE message failed");',
    "Start a log text with a small letter",
  ],
  [
    "an error that sets its name in the constructor",
    'export class PartError extends Error { public constructor() { super("a"); this.name = "PartError"; } }',
    'export class PartError extends Error { public override name = "PartError"; public constructor() { super("a"); } }',
    'Write public override name = "X"',
  ],
])("repairs %s", async (...[, bad, good, message]) => {
  expect.hasAssertions();
  const { cwd, found, left } = await repaired({ [LIB]: bad });
  expect(found.join("\n")).toContain(message);
  expect(left).toStrictEqual([]);
  await expect(read(cwd, LIB)).resolves.toBe(flat(good));
});

test.each([
  [
    "a length of a schema that may have no length",
    `${ZOD}export const aSchema = nameSchema.check(z.minLength(1));`,
    "Write each check as a method",
  ],
  ...[
    "z.date().check(z.gte(start))",
    "z.lazy(() => z.string()).check(z.minLength(1))",
    'z.enum(["a"]).check(z.minLength(1))',
    "z.preprocess(clean, z.string()).check(z.minLength(1))",
    "z.string().array().check(z.trim())",
    "z.string().check(z.gte(1))",
  ].map((schema): [string, string, string] => [
    `${schema}, which has no such method`,
    `${ZOD}export const aSchema = ${schema};`,
    "Write each check as a method",
  ]),
  [
    "a check outside a schema",
    `${ZOD}export const notEmpty = z.minLength(1);`,
    "Write schema.min(...)",
  ],
  [
    "a whole number with a message, or after another check",
    `${ZOD}export const aSchema = z.number("No number").int();\nexport const bSchema = z.number().min(1).int();`,
    "Write z.int()",
  ],
  [
    "a constant whose new name is taken",
    "const json = { a: 1 };\nconst PORT = 1;\nconst port = 2;\nexport const read = () => [json, PORT, port];",
    "which is taken here",
  ],
  [
    "a log text that starts with a name of two words",
    'log.warn("Post Analysis lookups are full.");',
    "Put a word in front of any other name",
  ],
  [
    "a log text with a value in it",
    `log.warn(\`\${name} failed\`, { error });`,
    "put what changes in the fields",
  ],
])("refuses %s, and leaves it to a person", async (...[, bad, message]) => {
  expect.hasAssertions();
  const { cwd, found, left } = await repaired({ [LIB]: bad });
  expect(found.join("\n")).toContain(message);
  expect(left).toHaveLength(found.length);
  await expect(read(cwd, LIB)).resolves.toBe(flat(bad));
});

test("leaves correct code alone", async () => {
  expect.hasAssertions();
  const cwd = await project({
    "plan.json": "{}",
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

test("a new name follows into every file that imports it", async () => {
  expect.hasAssertions();
  const user = "apps/web/src/lib/use.ts";
  const kept = "apps/api/src/lib/kept.ts";
  const { cwd, left } = await repaired({
    [LIB]: "export const pageSize = 10;\nexport const other = () => 1;\n",
    "scripts/part.sh": "# The part\necho done\n",
    [user]:
      'import { other, pageSize } from "../../../api/src/lib/part.ts";\nexport const read = () => ({ pageSize, other });\n',
    [kept]:
      'import { pageSize as size } from "#/lib/part.ts";\nexport const read = () => size;\n',
  });
  expect(left).toStrictEqual([]);
  await expect(read(cwd, LIB)).resolves.toContain("export const PAGE_SIZE");
  await expect(read(cwd, user)).resolves.toBe(
    'import { other, PAGE_SIZE } from "../../../api/src/lib/part.ts"; export const read = () => ({ pageSize: PAGE_SIZE, other });',
  );
  await expect(read(cwd, kept)).resolves.toBe(
    'import { PAGE_SIZE as size } from "#/lib/part.ts"; export const read = () => size;',
  );
});

const OTHER = "apps/web/src/lib/other.ts";
const PART = "../../../api/src/lib/part.ts";

test.each([
  [
    "a constant, when a file that imports it already has the new name",
    "export const pageSize = 10;",
    { [OTHER]: `import { pageSize } from "${PART}";\nconst PAGE_SIZE = 5;` },
  ],
  [
    "a constant, when a list of exports passes it on beside the new name",
    "export const pageSize = 10;",
    {
      [OTHER]: `export { pageSize } from "${PART}";\nexport { PAGE_SIZE } from "./size.ts";`,
      "apps/web/src/lib/size.ts": "export const PAGE_SIZE = 5;",
      "apps/web/src/lib/use.ts": 'import { pageSize } from "./other.ts";',
    },
  ],
  [
    "a constant, when a file imports everything",
    "export const pageSize = 10;",
    { [OTHER]: `import * as part from "${PART}";` },
  ],
  [
    "a constant, when a file loads it later",
    "export const pageSize = 10;",
    { [OTHER]: `const { pageSize = 5 } = await import("${PART}");` },
  ],
  [
    "a constant, when a file imports the new name from the package",
    "export const pageSize = 10;",
    {
      "apps/api/package.json":
        '{ "name": "api", "dependencies": { "hono": "1.0.0" }, "exports": "./src/lib/part.ts" }',
      "apps/api/src/lib/use.ts": 'import { pageSize } from "./part.ts";',
      "apps/api/src/lib/twice.ts":
        'import { pageSize } from "api";\nconst PAGE_SIZE = 5;',
    },
  ],
  [
    "a constant that no file imports by name",
    "export const pageSize = 10;",
    { [OTHER]: "const part = await import(partFile);" },
  ],
  [
    "a constant that a script outside the type check imports",
    "export const pageSize = 10;",
    {
      "scripts/show.mjs":
        'import { pageSize } from "../apps/api/src/lib/part.ts";',
    },
  ],
  [
    "a constant that is exported in a list",
    "const pageSize = 10;\nexport { pageSize };",
    { [OTHER]: `import { pageSize } from "${PART}";` },
  ],
  [
    "a constant, when a local name has the new name",
    "const pageSize = 10;\nexport const read = (PAGE_SIZE: number) => PAGE_SIZE + pageSize;",
    {},
  ],
  [
    "a schema that comes from zod/mini through another file",
    `${ZOD}import { nameSchema } from "#/lib/names.ts";\nexport const aSchema = z.optional(nameSchema);\nexport const bSchema = nameSchema.check(z.refine(isName));`,
    {
      "apps/api/src/lib/names.ts": 'export { nameSchema } from "./small.ts";',
      "apps/api/src/lib/small.ts":
        'import { z } from "zod/mini";\nexport const nameSchema = z.string();',
    },
  ],
  [
    "a schema that a function gets",
    `${ZOD}export const maybe = (schema: AnySchema) => z.optional(schema);`,
    {},
  ],
  [
    "a log text that a test compares",
    'log.warn("Profile lookup failed.");',
    {
      "apps/api/src/routes/part.test.ts":
        "expect(line).toMatch(/Error.*Profile lookup/u);",
    },
  ],
  [
    "a log text whose end a script compares",
    'log.warn("a read failed:");',
    { "scripts/show.mjs": 'const isRead = line.includes("read failed:");' },
  ],
  ...Object.entries({
    "scripts/watch.sh": 'grep -q "Failed" api.log',
    "scripts/watch": "grep Failed api.log",
    "alerts.yaml": "match: Failed",
  }).map(([file, words]): [string, string, Record<string, string>] => [
    `a log text whose first word ${file} looks for`,
    'log.warn("Failed to read");',
    { [file]: words },
  ]),
  [
    "a value that is read with get from something else",
    'export const read = (c: Map<string, string>) => c.get("user");',
    {},
  ],
  [
    "an error name inside a condition",
    'export class PartError extends Error { public constructor(isOld: boolean) { super("a"); if (isOld) { this.name = "OldError"; } } }',
    {},
  ],
  [
    "an error name in a class whose parent may be no error",
    'export class PartError extends Base { public constructor() { super("a"); this.name = "PartError"; } }',
    {},
  ],
  [
    "an error name that the class reads before",
    'export class PartError extends Error { public label = this.name; public constructor() { super("a"); this.name = "PartError"; } }',
    {},
  ],
])("reports but does not repair %s", async (...[, bad, more]) => {
  expect.hasAssertions();
  const files = { [LIB]: bad, ...more };
  const { cwd, left } = await repaired(files);
  expect(left).not.toStrictEqual([]);
  const after = await Promise.all(
    Object.keys(files).map(async (path) => read(cwd, path)),
  );
  expect(after).toStrictEqual(Object.values(files).map((text) => flat(text)));
});

test("asks for a name with a hyphen in brackets", async () => {
  expect.hasAssertions();
  const cwd = await project({
    "plan.json": "{}",
    [LIB]: 'export const read = (c: Page) => c.get("user-id");',
  });
  const found = await lint(cwd);
  expect(found).toHaveLength(1);
  expect(found[0]).toContain('Write c.var["user-id"]');
});

test("leaves the name of a class that is no error, and a local function with the name of an import", async () => {
  expect.hasAssertions();
  const cwd = await project({
    "plan.json": "{}",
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
