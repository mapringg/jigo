import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";
import { z } from "zod";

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
const SMALL_LETTER = "Start a log text with a small letter";

test.each([
  ["z.optional(z.string())", "Write schema.optional(...)"],
  ['z._default(z.string(), "")', "Write schema.default(...)"],
  [
    "z.string().check(z.trim(), z.minLength(1))",
    "Write .trim(...).min(...) as",
  ],
  ["z.date().check(z.gte(start))", "Write .min(...) as a method of the schema"],
  ["z.date().check(z.gt(start), z.lte(end))", "Write .max(...) as a method"],
  ["z.string().min(1).with(z.maxLength(9))", "z.maxLength(...) in .with(...)"],
  ["z.iso.date().check(z.minLength(2))", "Write .min(...) as"],
  ["z.string().optional().array().check(z.maxLength(2))", "Write .max(...) as"],
  [
    "z.number().min(1).check(z.int())",
    "Write z.int(...) in place of z.number()",
  ],
  ["z.string().trim().check(z.email())", "Write .pipe(z.email(...)) after"],
  ["z.string().check(z.trim(), z.email())", "Write .pipe(z.email(...)) after"],
  ["z.string().check(z.trim()).check(z.email())", "Write .pipe(z.email(...))"],
  ["z.string().check(z.email())", "Write z.email(...) in place of z.string()"],
  ["z.string().transform(clean).check(z.refine(isTag))", "Write .refine(...)"],
  ["z.gte(1)", "Write z.gte(...) as a method of the schema, if it has one"],
  ["z.number().int()", "Write z.int()"],
  ["z.number().min(1).int()", "Write z.int()"],
])("reports the schema %s", async (schema, message) => {
  expect.hasAssertions();
  await reports(`${ZOD}export const aSchema = ${schema};`, message);
});

const { map: mapOf } = z;
const KINDS = {
  array: z.array(z.string()),
  bigint: z.bigint(),
  date: z.date(),
  email: z.email(),
  file: z.file(),
  int: z.int(),
  map: mapOf(z.string(), z.string()),
  number: z.number(),
  set: z.set(z.string()),
  string: z.string(),
};
const LENGTHS = { maxLength: "max", minLength: "min" };
const SIZES = { maxSize: "max", minSize: "min" };
const SHORT: Record<string, Record<string, string>> = {
  array: LENGTHS,
  date: { gte: "min", lte: "max" },
  email: LENGTHS,
  file: SIZES,
  map: SIZES,
  set: SIZES,
  string: LENGTHS,
};
const CHECKS = [
  "endsWith gt gte includes length lowercase lt lte maxLength maxSize mime",
  "minLength minSize multipleOf negative nonnegative nonpositive normalize",
  "overwrite positive refine regex size slugify startsWith superRefine",
  "toLowerCase toUpperCase trim uppercase",
]
  .join(" ")
  .split(" ");

test("knows which checks have a method in the real zod, and leaves the others", async () => {
  expect.hasAssertions();
  const cases = Object.entries(KINDS).flatMap(([kind, schema]) =>
    CHECKS.map((name) => {
      const to = SHORT[kind]?.[name] ?? name;
      const isMethod = typeof Reflect.get(schema, to) === "function";
      return { kind, name, to: isMethod ? to : "" };
    }),
  );
  const cwd = await project({
    [LIB]: `${ZOD}${cases.map(({ kind, name }, index) => `export const s${index} = z.${kind}().check(z.${name}(a));\n`).join("")}`,
  });
  const found = await lint(cwd);
  const told = found.map((line) => {
    const { row, to } =
      /:(?<row>\d+):\d+: Write \.(?<to>\w+)\(/u.exec(line)?.groups ?? {};
    return `${row} ${to}`;
  });
  expect(told).toStrictEqual(
    cases.flatMap(({ to }, index) => (to === "" ? [] : [`${index + 2} ${to}`])),
  );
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
  ...[
    'export const read = (context: AppContext) => context.get("user");',
    'export const read = factory.defineHandler({ response: s })(async (c) => find(c.get("user").id));',
    'const check: MiddlewareHandler<Env> = async (c, next) => use(c.get("user"), next);',
    'app.use(async (c, next) => use(c.get("user"), next));',
    'app.get("/tags", (c) => use(c.get("user")));',
    'export const needs = (role: Role): MiddlewareHandler<Env> => async (c, next) => use(c.get("user"), role, next);',
    'export function needs(role: Role): MiddlewareHandler { return async (c, next) => use(c.get("user"), role, next); }',
    'app.use(except((c) => use(c.get("user"))));',
    'app.get(PATH, (c) => use(c.get("user")));',
    'app.on(["GET"], "/tags", (c) => use(c.get("user")));',
    'make().get(`/tags/${id}`, (c) => use(c.get("user")));',
    'export const read = (c: Readonly<Context>) => use(c.get("user"));',
    'export const read = (c: Context | undefined) => use(c.get("user"));',
    'export const read = ((c) => use(c.get("user"))) satisfies Handler;',
    'export function read() { const c = getContext<Env>(); return use(c.get("user")); }',
    'export const read = ({ c, id }: Saved) => use(c.get("user"), id);',
    'app.onError((error, c) => use(c.get("user")));',
    'export const read = make((c, input) => c.json(c.get("user"), input));',
  ].map(
    (code) =>
      [`a value of the request read in ${code}`, code, ".var.user"] as const,
  ),
  [
    "an error that sets its name in the constructor",
    'export class PartError extends Error { public constructor() { super("a"); this.name = "PartError"; } }',
    NAME_ERROR,
  ],
  [
    "constants that build on each other",
    "const shiftMs = 8 * 60 * 60_000;\nconst WEEK_MS = 5 * shiftMs;\nexport const read = () => WEEK_MS;",
    "Name it SHIFT_MS, in this file and in every file that uses it",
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
export const soonSchema = z.date().check(z.gt(start), z.lt(end));
export const cleanSchema = z.string().transform(clean).check(z.minLength(1));
export const orSchema = z.string().default("a").check(isLong ? z.minLength(1) : z.minLength(2));
export const againSchema = cleanSchema.check(z.maxLength(5));
export const itselfSchema = itselfSchema.min(1).check(z.minLength(1));
export const insideSchema = z.array(z.date()).unwrap().check(z.minLength(1));
export const importedSchema = otherSchema.check(z.minLength(1));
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
  log.info(123.5);
  return address.check(text, "ipv6");
}
const _ = 1;
const c = new Map([["a", offset]]);
export const kept = [c.get("a"), (ctx: Headers) => ctx.get("accept"), rows.map((context) => context.get("name"))];
export const typed = [(ctx: Map<string, Context>) => ctx.get("user"), (c: AudioContext) => c.get("user"), ({ c }: { c: Headers }) => c.get("user"), store.get("key", (c) => c.get("user"))];
const writtenSchema: z.ZodType<string> = z.string();
export const typedSchema = writtenSchema.check(z.minLength(1));
export const coercedSchema = z.coerce.number().check(z.int());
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

const partOf = (folder: string) => `apps/${folder}/src/lib/part.tsx`;

test("reads the log texts of every app", async () => {
  expect.hasAssertions();
  const code =
    'const pageSize = 10;\nexport function read(c: Context) { log.error("Reading failed", { error }); log.error("reading failed"); return c.get("a", pageSize); }\n';
  const cwd = await project({
    "apps/mobile/package.json": '{ "dependencies": { "expo": "1.0.0" } }',
    "apps/marketing/package.json": '{ "dependencies": { "astro": "1.0.0" } }',
    [partOf("web")]: code,
    [partOf("mobile")]: code,
    [partOf("marketing")]: code,
  });
  const found = await lint(cwd);
  expect(found).toHaveLength(3);
  for (const line of found) {
    expect(line).toContain(SMALL_LETTER);
  }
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

const NO_IMPORT = "Write crypto.randomUUID()";
const TOKEN = "Make a secret or a short ID with randomToken(bytes)";
const ASK_OUTSIDE = "Call an outside service with askOutside(";
const ANY_ADDRESS = "This function calls any address";
const OPEN_REDIS = "Open Redis with openRedis(";
const USES_UNIT = "End the name of a time with its unit";
const REPOSITORY = "repositories/rates.ts";
const SERVICE = "services/rates.ts";

test.each([
  [
    REPOSITORY,
    'import { askAt } from "#/lib/public-web.ts";',
    "Call an address that a person or another website gave",
  ],
  [REPOSITORY, 'import axios from "axios";', ASK_OUTSIDE],
  [REPOSITORY, 'import { fetch } from "bun";', ASK_OUTSIDE],
  [SERVICE, 'import * as outside from "#/lib/outside.ts";', ANY_ADDRESS],
  ["lib/part.ts", "const LONGEST_DELAY = 5;", USES_UNIT],
  [
    REPOSITORY,
    'export const read = () => fetch("https://a.test");',
    ASK_OUTSIDE,
  ],
  [REPOSITORY, "export const read = (send = fetch) => send;", ASK_OUTSIDE],
  [
    REPOSITORY,
    'export const read = () => Bun.fetch("https://a.test");',
    ASK_OUTSIDE,
  ],
  [
    REPOSITORY,
    'import https from "node:https";\nhttps.get("https://a.test");',
    ASK_OUTSIDE,
  ],
  [
    SERVICE,
    "export const provider = make({ fetch });",
    "from #/lib/outside.ts, in #/repositories/<service>.ts",
  ],
  [
    SERVICE,
    'import { tracedFetch } from "#/repositories/traced-fetch.ts";',
    ANY_ADDRESS,
  ],
  [SERVICE, 'import { askOutside } from "#/lib/outside.ts";', ANY_ADDRESS],
  [
    "lib/part.ts",
    'import { askPublic } from "#/lib/public-web.ts";',
    ANY_ADDRESS,
  ],
  ["lib/redis.ts", 'import { Redis } from "ioredis";', OPEN_REDIS],
  ["lib/redis.ts", 'import { RedisClient } from "bun";', OPEN_REDIS],
  ["lib/redis.ts", "export const store = Bun.redis;", OPEN_REDIS],
  [
    "lib/guard.ts",
    'import { BlockList, isIP } from "node:net";',
    "It holds the one list of addresses",
  ],
  [SERVICE, 'import { randomUUID } from "node:crypto";', NO_IMPORT],
  ["routes/rates.test.ts", 'import { randomUUID } from "crypto";', NO_IMPORT],
  [
    SERVICE,
    "export const id = () => crypto.getRandomValues(new Uint8Array(6));",
    TOKEN,
  ],
  [
    "lib/part.ts",
    'export const id = () => randomBytes(32).toString("base64url");',
    TOKEN,
  ],
  [
    "lib/part.ts",
    'export const id = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");',
    TOKEN,
  ],
  ["lib/part.ts", "const LAUNCH_TIMEOUT = 30_000;", USES_UNIT],
  ["lib/part.ts", "const STOP_TRYING_AFTER = 5 * 60 * 1000;", USES_UNIT],
  ["lib/part.ts", "const HOUR = 60 * 60 * 1000;", "Import HOUR_MS from"],
  ["lib/part.ts", "const DAY = 86_400_000;", "Import DAY_MS from"],
  ["lib/part.ts", "const minute = 60_000;", "Import MINUTE_MS from"],
  ["lib/part.ts", "const WEEK = 604_800_000;", USES_UNIT],
  [
    "lib/part.ts",
    "const cacheTimeout = 5000;",
    "UPPER_CASE, such as CACHE_TIMEOUT_MS",
  ],
  [
    "lib/part.ts",
    "const CACHE_TIMEOUT_MS = 1;\nconst cacheTimeout = 5000;",
    "CACHE_TIMEOUT_MS is taken here",
  ],
  ["lib/part.ts", "const dayMs = 86_400_000;", "Import DAY_MS from"],
  ["lib/part.ts", "const rowsMax = 10;", "Name it MAX_ROWS."],
  [
    "lib/part.ts",
    "const MAX_PAGE = 3;\nconst PAGE_MAX = 10;",
    "MAX_PAGE is taken here",
  ],
  [
    REPOSITORY,
    'import http from "node:http";\nhttp.request("http://a.test");',
    ASK_OUTSIDE,
  ],
  [REPOSITORY, 'import { get } from "node:https";', ASK_OUTSIDE],
  ["lib/part.ts", "const DELAY_MAX = 5000;", "Name it MAX_DELAY_MS, or"],
  ["lib/part.ts", "const HOUR_MAX = 23;", "Name it MAX_HOUR."],
  ["lib/part.ts", "const MOST_AT_ONCE = 4;", "Name it MAX_AT_ONCE."],
  [
    SERVICE,
    'import { askAt } from "#/lib/public-web.ts";',
    "in #/repositories/<service>.ts",
  ],
  ["lib/part.ts", "export const QUARTER_HOUR = 15 * MINUTE_MS;", USES_UNIT],
  [
    "lib/part.ts",
    "const DAY_MS = 86_400_000;",
    "Import DAY_MS from #/lib/timer.ts",
  ],
  ["lib/part.ts", "const MOST_ROWS = 10;", "Name it MAX_ROWS"],
  ["lib/part.ts", "export const PAGE_SIZE_MAX = 10;", "Name it MAX_PAGE_SIZE"],
])("in %s, reports %s", async (path, code, message) => {
  expect.hasAssertions();
  const cwd = await project({ [`apps/api/src/${path}`]: `${code}\n` });
  const found = await lint(cwd);
  expect(found).toHaveLength(1);
  expect(found[0]).toContain(message);
  await expect(lint(cwd, "--fix")).resolves.toStrictEqual(found);
});

test("leaves the shared files, tests and other names alone", async () => {
  expect.hasAssertions();
  const shared = nodePath.join(import.meta.dirname, "../src/shared");
  const names = [
    "create-once",
    "open-redis",
    "outside",
    "public-web",
    "random-token",
    "timer",
  ];
  const texts = await Promise.all(
    names.map(
      async (name) =>
        [
          `apps/api/src/lib/${name}.ts`,
          await Bun.file(nodePath.join(shared, `${name}.ts`)).text(),
        ] as const,
    ),
  );
  const cwd = await project({
    ...Object.fromEntries(texts),
    "apps/api/src/lib/outside.fixture.ts":
      'import { createServer } from "node:http";\nimport { BlockList } from "node:net";\nawait fetch("http://127.0.0.1");\nexport const id = () => randomBytes(2);\n',
    "apps/api/src/server.ts":
      "export const start = () => serve({ fetch: app.fetch });\nexport type Send = typeof fetch;\n",
    "apps/api/src/repositories/rates.ts": `import type { Redis } from "ioredis";
import { askOutside } from "#/lib/outside.ts";
import { tracedFetch } from "#/repositories/traced-fetch.ts";
export async function readRates(fetch: Ask) { return [await askOutside(url), await tracedFetch(url), await fetch(url)]; }
`,
    "apps/api/src/services/rates.ts":
      'import { readRates } from "#/repositories/rates.ts";\nimport { recordFetch } from "#/repositories/counts.ts";\nimport { outsideError } from "#/lib/outside.ts";\nexport const id = () => [readRates, recordFetch, outsideError, crypto.randomUUID()];\n',
    "apps/api/src/repositories/names.ts": `import http, { STATUS_CODES } from "node:http";
import { ReplyError } from "ioredis";
export const readNames = () => [STATUS_CODES, http.STATUS_CODES, ReplyError];
`,
    "apps/api/src/repositories/types.ts": `import type { RedisClient, fetch } from "bun";
import { type RedisClient as Client, type fetch as Ask } from "bun";
import type { randomUUID } from "node:crypto";
import { type randomUUID as Uuid } from "node:crypto";
import type { askAt } from "#/lib/public-web.ts";
export type All = [RedisClient, Client, Ask, Uuid, typeof fetch, typeof askAt, typeof randomUUID];
`,
    [LIB]: `import { randomBytes } from "node:crypto";
import type { BlockList } from "node:net";
import { type Redis } from "ioredis";
const TIMEOUT_STATUS = 504;
const MAX_TIMEOUT_RETRIES = 3;
const BACKOFF_FACTOR = 2;
const START_HOUR = 9;
const FIRST_DAY = 1;
const LIFETIME_DAYS = 30;
const TIMEOUT_MS = 5000;
const TTL_SECONDS = 60 * 60;
const RELOADS_PER_DAY = 2;
const HOURS_IN_DAY = 24;
const LAST_DAY = Date.UTC(2021, 10, 2);
const DAYS = 7;
const DAY = "Monday";
const MAX_ROWS = 10;
const RESULT_WINDOW = 10_000;
const MOST_LIKED = "likes";
const SECOND = 2;
const BILLING_DAY = 1;
const CUTOFF_HOUR = 17;
const RESET_HOUR = 0;
const LOCK_AFTER = 5;
const REPORT_AFTER = 10 * 1000;
const BACKOFF = 2;
const MOST_RECENT = 10;
const MOST_RECENT_POSTS = 10;
const MOST_SERIOUS = 3;
const MOST_STATUS = 3;
const MINUTES_OF_DAY = 24 * 60;
const MAX_HOUR = 23;
const MAX_DELAY_MS = 5000;
export const iv = () => { const DAY_MS = 5; return [randomBytes(12), DAY_MS]; };
`,
  });
  await expect(lint(cwd)).resolves.toStrictEqual([]);
});
