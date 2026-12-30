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
  const text = await Bun.$`${process.execPath} lint -f unix ${args}`
    .cwd(cwd)
    .quiet()
    .nothrow()
    .text();
  return text
    .split("\n")
    .filter((line) => /jigo\((?:api|renamed-imports)\)/u.test(line));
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
    "a value of the request read with get",
    'export const read = (c: Context) => c.get("user");',
    "export const read = (c: Context) => c.var.user;",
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
    [LIB]: `${ZOD}
export const LIMITS = { rows: 10 };
const state = { count: 0 };
const queue = ["first"];
const waiting = new Map();
const isOpen = true;
const total = LIMITS.rows * 2;
const names = Object.keys(LIMITS);
export const aSchema = z.array(z.string().min(1).optional()).check(noDoubles);
export const portSchema = z.coerce.number().int();
export const reader = { read: () => queue };
export function next(headers: Headers) {
  const text = "inside a function";
  state.count += 1;
  queue.push(headers.get("accept") ?? text);
  waiting.set(total, names);
  log.warn("LINE did not answer", { isOpen });
  log.warn("MongoDB did not answer");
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
    [user]:
      'import { other, pageSize } from "../../../api/src/lib/part.ts";\nexport const read = () => ({ pageSize, other });\n',
    [kept]:
      'import { pageSize as size } from "#/lib/part.ts";\nexport { pageSize } from "#/lib/part.ts";\nexport const read = () => size;\n',
  });
  expect(left).toStrictEqual([]);
  await expect(read(cwd, LIB)).resolves.toContain("export const PAGE_SIZE");
  await expect(read(cwd, user)).resolves.toBe(
    'import { other, PAGE_SIZE } from "../../../api/src/lib/part.ts"; export const read = () => ({ pageSize: PAGE_SIZE, other });',
  );
  await expect(read(cwd, kept)).resolves.toBe(
    'import { PAGE_SIZE as size } from "#/lib/part.ts"; export { PAGE_SIZE } from "#/lib/part.ts"; export const read = () => size;',
  );
});
