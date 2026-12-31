import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

import config from "../oxlint.config.ts";
import plugin from "../src/shape.ts";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-"));

afterAll(async () => rm(root, { recursive: true }));

const CHECK = nodePath.join(import.meta.dirname, "../src/check.ts");

async function problemsOf(name: string, base = "") {
  const code = `const { ${name} } = await import("${CHECK}"); console.log((await ${name}("${base}")).join("\\0"));`;
  const { exitCode, stdout, stderr } = await Bun.$`bun -e ${code}`
    .quiet()
    .nothrow();
  if (exitCode !== 0) {
    throw new Error(stderr.toString());
  }
  return stdout.toString().trim().split("\0").filter(Boolean);
}
const layoutProblems = async (base?: string) =>
  problemsOf("layoutProblems", base);
const versionProblems = async () => problemsOf("versionProblems");

const uses = (...names: string[]) =>
  JSON.stringify({
    dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])),
  });

const inOrder = (names: string[]) =>
  names.toSorted((a, b) => a.localeCompare(b));
const filesIn = (problems: string[]) =>
  inOrder(problems.map((problem) => problem.split(":")[0] ?? ""));

const API = "apps/api/src";
const WEB = "apps/web/src";
const LINT = `[lint]\nconfig = "${nodePath.join(import.meta.dirname, "shape-only/oxlint.config.ts")}"\n`;

async function repo(changes: Record<string, string> = {}) {
  const folder = nodePath.join(root, crypto.randomUUID());
  await cp(nodePath.join(import.meta.dirname, "example"), folder, {
    recursive: true,
  });
  await Bun.write(nodePath.join(folder, "bunfig.toml"), LINT);
  await Promise.all(
    Object.entries(changes).map(async ([path, text]) =>
      Bun.write(nodePath.join(folder, path), text),
    ),
  );
  return folder;
}

async function lint(changes: Record<string, string>) {
  const cwd = await repo(changes);
  const child = Bun.spawn([process.execPath, "lint", "-f", "unix"], {
    cwd,
    stdout: "pipe",
    stderr: "ignore",
  });
  return child.stdout.text();
}

async function plant(path: string, from: string, to: string) {
  const text = await Bun.file(
    nodePath.join(import.meta.dirname, "example", path),
  ).text();
  expect(text).toContain(from);
  return lint({ [path]: text.replace(from, to) });
}

test("the example has no problems", async () => {
  expect.hasAssertions();
  await expect(lint({})).resolves.toBe("");
});

test("a route with a checked part of the address, and one with an empty answer, have no problems", async () => {
  expect.hasAssertions();
  const route = await Bun.file(
    nodePath.join(import.meta.dirname, "example", `${API}/routes/notes.ts`),
  ).text();
  const good = route
    .replace('.post(\n    "/"', '.post(\n    "/:id"')
    .replace(
      "json: createNoteSchema",
      "param: idSchema, json: createNoteSchema",
    )
    .replace("(c, note) => c.json(note, 201)", "(c) => c.body(null, 204)");
  await expect(lint({ [`${API}/routes/notes.ts`]: good })).resolves.toBe("");
});

const appFile = `${API}/app.ts`;
const OK = '() => ({ status: "ok" })';
const READY =
  'async (c) => (await databaseAnswers()) ? { status: "ok" } : c.body(null, 503)';

async function withReady(ready: string) {
  const text = await Bun.file(
    nodePath.join(import.meta.dirname, "example", appFile),
  ).text();
  return text.replace(
    ".use(authenticate)",
    `.get("/ready", ${ready})\n  .use(authenticate)`,
  );
}

test("the health answers and their test have no problems, without a route file", async () => {
  expect.hasAssertions();
  const found = await lint({
    [appFile]: await withReady(`factory.defineHandler(${READY})`),
    [`${API}/routes/health.test.ts`]:
      'import { app } from "#/app.ts";\ntest("a", async () => testClient(app).health.$get());\n',
  });
  expect(found).toBe("");
});

test.each([
  ["no handler that Hono checks", READY],
  [
    "an error's text",
    'factory.defineHandler(async (c) => (await databaseAnswers()) ? { status: "ok" } : c.text(reason, 503))',
  ],
  [
    "the version",
    'factory.defineHandler(async (c) => (await databaseAnswers()) ? { status: "ok", version } : c.body(null, 503))',
  ],
  [
    "another status when it fails",
    'factory.defineHandler(async (c) => (await databaseAnswers()) ? { status: "ok" } : c.body(null, 500))',
  ],
  [
    "an error's text in a header",
    'factory.defineHandler(async (c) => (await databaseAnswers()) ? { status: "ok" } : c.body(null, 503, { "x-error": reason }))',
  ],
  ["no check", `factory.defineHandler(${OK})`],
])("refuses /ready with %s", async (_, ready) => {
  expect.hasAssertions();
  await expect(lint({ [appFile]: await withReady(ready) })).resolves.toContain(
    "Say whether the app can work",
  );
});

test.each([
  ["text", OK, '(c) => c.text("ok", 200)'],
  ["another field", 'status: "ok"', "ok: true"],
  ["the version", 'status: "ok"', 'status: "ok", version'],
  [
    "a check of the database",
    OK,
    `async () => { await ping(); return { status: "ok" }; }`,
  ],
  ["a request it reads", OK, '(c) => ({ status: "ok" })'],
  ["work done first", OK, `pingDatabase, ${OK}`],
  [
    "input it needs",
    `(${OK})`,
    `({ query: areaSchema, response: healthSchema })(${OK})`,
  ],
  [
    "a schema that can add to the answer",
    `(${OK})`,
    `({ response: healthSchema })(${OK})`,
  ],
  [
    "another answer before it",
    ".get(",
    '.get("/health", (c) => c.text("ok")).get(',
  ],
])("refuses /health with %s", async (_, from, to) => {
  expect.hasAssertions();
  await expect(plant(appFile, from, to)).resolves.toContain(
    "Say that the app runs",
  );
});

const notesRoute = `${API}/routes/notes.ts`;
const notesDb = `${API}/repositories/notes.ts`;
const service = `${API}/services/sessions.ts`;
const schema = `${API}/schemas/notes.ts`;
const list = `${WEB}/components/interfaces/notes/note-list.tsx`;
const query = `${WEB}/data/notes/notes-query.ts`;
const change = `${WEB}/data/notes/note-create-mutation.ts`;
const page = `${WEB}/routes/_app/notes.tsx`;
const apiTest = `${API}/routes/notes.test.ts`;
const LIST = "listNotes(c.var.auth.user.id)";
const FIRST = "export async function listNotes(ownerId: string) {";

test.each([
  [
    "an answer without a schema",
    notesRoute,
    "{ response: noteListSchema }",
    "{}",
    "Add response",
  ],
  [
    "an answer sent by hand",
    notesRoute,
    LIST,
    `c.json(await ${LIST})`,
    "Return the value",
  ],
  [
    "a part of the address that nobody checked",
    notesRoute,
    '.post(\n    "/"',
    '.post(\n    "/:id"',
    "Add param",
  ],
  [
    "a handler that is written elsewhere",
    notesRoute,
    ".createApp()",
    '.createApp().get("/:id", readNote)',
    "Add param",
  ],
  [
    "a body from any website",
    notesRoute,
    "json: createNoteSchema",
    "body: createNoteSchema",
    "Use json, or form",
  ],
  [
    "another value than the checked one",
    notesRoute,
    "(c, note) => c.json(note, 201)",
    "(c) => c.json(secret, 201)",
    "send the checked value",
  ],
  [
    "input that nobody checked",
    notesRoute,
    LIST,
    "listNotes(c.req.query('owner'))",
    "Name the input's schema",
  ],
  [
    "no sign-in check",
    `${API}/app.ts`,
    ".use(authenticate)",
    "",
    "Add .use(authenticate)",
  ],
  [
    "no line for each request",
    `${API}/app.ts`,
    ".use(accessLog)",
    "",
    "Add .use(accessLog)",
  ],
  [
    "a request log of its own",
    `${API}/app.ts`,
    "#/lib/request-log.ts",
    "#/middleware/request-id.ts",
    "Import accessLog and requestId from #/lib/request-log.ts",
  ],
  [
    "a JSON check of its own",
    `${API}/app.ts`,
    "#/lib/json-only.ts",
    "#/middleware/json-only.ts",
    "Import jsonOnly from #/lib/json-only.ts",
  ],
  [
    "a sign-in check before the check for other websites",
    `${API}/app.ts`,
    ".use(csrf)",
    ".use(authenticate).use(csrf)",
    "Put .use(csrf) earlier",
  ],
  [
    "a refusal's form before the routes",
    `${API}/app.ts`,
    '.route("/api/sessions", sessionsRoutes)',
    '.onError(onError).route("/api/sessions", sessionsRoutes)',
    "Put .onError(...) and then .notFound(...) last",
  ],
  [
    "the two last handlers in another order",
    `${API}/app.ts`,
    ".onError(onError)\n  .notFound(onNotFound)",
    ".notFound(onNotFound).onError(onError)",
    "Put .onError(...) and then .notFound(...) last",
  ],
  [
    "a last handler outside the chain",
    `${API}/app.ts`,
    ".notFound(onNotFound);",
    ";\napp.notFound(onNotFound);",
    "Build the app in one chain",
  ],
  [
    "no form for an unknown address",
    `${API}/app.ts`,
    ".notFound(onNotFound)",
    "",
    "End the chain with .notFound(onNotFound)",
  ],
  [
    "no size limit",
    `${API}/app.ts`,
    ".use(limitBody)",
    "",
    "Add .use(limitBody)",
  ],
  [
    "no check for other websites",
    `${API}/app.ts`,
    ".use(csrf)",
    "",
    "Add .use(csrf)",
  ],
  [
    "a server that starts in its own way",
    `${API}/server.ts`,
    "const server = serve({",
    "const server = Bun.serve({",
    "Start the server with serve",
  ],
  [
    "JSON that is read without a check",
    service,
    "import { env }",
    "export const read = (text: string): unknown => JSON.parse(text);\nimport { env }",
    "Use parseJson(schema, text)",
  ],
  [
    "JSON that a server file reads without a check",
    `${API}/server.ts`,
    "stopOnSignals(env",
    'const list: unknown = JSON.parse("[]");\nvoid list;\nstopOnSignals(env',
    "Use parseJson(schema, text)",
  ],
  [
    "an error of Hono under another name",
    service,
    "import { env }",
    'import { HTTPException as Refusal } from "hono/http-exception";\nexport const refused = () => new Refusal(404);\nimport { env }',
    "Refuse with new ApiError(code",
  ],
  [
    "an error of Hono instead of ours",
    service,
    "import { env }",
    'import { HTTPException } from "hono/http-exception";\nexport const refused = () => new HTTPException(404);\nimport { env }',
    "Refuse with new ApiError(code",
  ],
  [
    "a network call in a route",
    notesRoute,
    LIST,
    'fetch("https://example.com")',
    "Call an outside service",
  ],
  [
    "Bun's SQL in a route",
    notesRoute,
    LIST,
    "Bun.sql`select 1`",
    "Bun's network",
  ],
  [
    "Bun's files through globalThis",
    notesRoute,
    LIST,
    "globalThis.Bun.file('a')",
    "Call an outside service",
  ],
  [
    "a file call in a service",
    service,
    "import { env }",
    'import { readFile } from "node:fs/promises";\nimport { env }',
    "does not import node:fs",
  ],
  [
    "a database driver in a service",
    service,
    "import { env }",
    'import { Database } from "bun:sqlite";\nimport { env }',
    "does not import bun:sqlite",
  ],
  [
    "a database driver in a repository",
    notesDb,
    "import { nowIso",
    'import { MongoClient } from "mongodb";\nimport { nowIso',
    "Open the database in",
  ],
  [
    "a record type written by hand",
    notesDb,
    FIRST,
    `const rows = sql<{ id: string }>\`select\`;\n${FIRST}`,
    "checks every record",
  ],
  [
    "a record cast to a type",
    notesDb,
    "return note;",
    "return note as Note;",
    "checks every record",
  ],
  [
    "a schema that accepts everything",
    schema,
    "title: z.string()",
    "title: z.any()",
    "accepts every value",
  ],
  [
    "a schema that only claims a type",
    schema,
    "title: z.string()",
    "title: z.custom<string>()",
    "accepts every value",
  ],
  [
    "a mocked module",
    apiTest,
    'test("creates a note and lists it"',
    'vi.mock("#/app.ts");\ntest("creates a note and lists it"',
    "Run the real code",
  ],
  [
    "a fixed wait in a test",
    apiTest,
    'test("creates a note and lists it"',
    'await Bun.sleep(5);\ntest("creates a note and lists it"',
    "Await the real event",
  ],
  [
    "a test that is skipped",
    apiTest,
    'test("rejects an empty title"',
    'test.skipIf(true)("rejects an empty title"',
    "A test always runs",
  ],
  [
    "sign-in checked for one address only",
    `${API}/app.ts`,
    ".use(authenticate)",
    '.use("/admin/*", authenticate)',
    "Add .use(authenticate)",
  ],
  [
    "sign-in checked for an address in a variable",
    `${API}/app.ts`,
    ".use(authenticate)",
    ".use(protectedPath, authenticate)",
    "Add .use(authenticate)",
  ],
  [
    "an answer changed on the way out",
    notesRoute,
    "=> c.json(note, 201)",
    "=> { const all = { ...note, token: 1 }; return c.json(all, 201); }",
    "send the checked value",
  ],
  [
    "the database in a service",
    service,
    "import { env }",
    'import { db } from "#/lib/database.ts";\nimport { env }',
    "Read and write records through",
  ],
  [
    "a server that stops in its own way",
    `${API}/server.ts`,
    "stopOnSignals(env.SHUTDOWN_TIMEOUT_MS, async () => server.stop());",
    'process.once("SIGTERM", () => void server.stop());',
    "Stop the server with stopOnSignals",
  ],
  [
    "a server with its own rules for its port",
    `${API}/env.ts`,
    "...serverEnv,",
    "",
    "Start the object with ...serverEnv",
  ],
  [
    "a server file that reads a setting itself",
    `${API}/server.ts`,
    "port: env.PORT",
    "port: Number(process.env.PORT)",
    "Read settings from #/env.ts",
  ],
  [
    "a server with its own port rule",
    `${API}/env.ts`,
    "...serverEnv,",
    "...serverEnv,\n    PORT: z.string(),",
    "Delete this. ...serverEnv has it",
  ],
  [
    "a server with its own rule for the time to stop",
    `${API}/env.ts`,
    "...serverEnv,",
    "...serverEnv,\n    SHUTDOWN_TIMEOUT_MS: z.coerce.number(),",
    "Delete this. ...serverEnv has it",
  ],
  [
    "a longer time to stop that nothing checks",
    `${API}/env.ts`,
    "...serverEnv,",
    "...serverEnv,\n    SHUTDOWN_TIMEOUT_MS: serverEnv.SHUTDOWN_TIMEOUT_MS.default(900_000),",
    "Delete this. ...serverEnv has it",
  ],
  [
    "a setting that a neighbour of the checker reads late",
    `${API}/app.ts`,
    "export type AppType",
    'import { readEnv } from "./lib/server-env.ts";\nexport const late = () => readEnv(z.object({}));\nexport type AppType',
    "Read settings from #/env.ts",
  ],
  [
    "an app file that reads a setting itself",
    appFile,
    "export type AppType",
    "export const origin = Bun.env.ORIGIN;\nexport type AppType",
    "Read settings from #/env.ts",
  ],
  [
    "a setting that is first read during a request",
    `${API}/app.ts`,
    "export type AppType",
    'import { readEnv } from "#/lib/server-env.ts";\nexport const late = () => readEnv(z.object({}));\nexport type AppType',
    "Read settings from #/env.ts",
  ],
  [
    "a setting that Bun reads past the check",
    `${API}/server.ts`,
    "port: env.PORT",
    "port: Number(Bun.env.PORT)",
    "Read settings from #/env.ts",
  ],
  [
    "a setting that is read past the check",
    `${API}/env.ts`,
    'z.string().default("notes.sqlite")',
    'z.string().default(process.env.OTHER_PATH ?? "")',
    "Add the setting to the object in readEnv",
  ],
  [
    "settings that are not checked",
    `${API}/env.ts`,
    "readEnv(",
    "z.parse(",
    "Export one checked object",
  ],
  [
    "a check added after the routes",
    `${API}/app.ts`,
    ".onError(onError)",
    ".use(authenticate).onError(onError)",
    "before the first .route",
  ],
  [
    "no health check",
    appFile,
    '"/health"',
    '"/ready"',
    "Say that the app runs",
  ],
  [
    "a health check behind the sign-in",
    appFile,
    '.get(\n    "/health",\n    factory.defineHandler(() => ({ status: "ok" })),\n  )\n  .use(authenticate)',
    '.use(authenticate)\n  .get(\n    "/health",\n    factory.defineHandler(() => ({ status: "ok" })),\n  )',
    'Before .use(authenticate), add .get("/health"',
  ],
  [
    "a readiness check added after the app",
    appFile,
    "export type AppType",
    'app.get("/ready", ready);\nexport type AppType',
    'Before .use(authenticate), add .get("/ready"',
  ],
  [
    "a health check in an app of its own",
    appFile,
    "export const app",
    'const own = factory.createApp().get("/health", factory.defineHandler(() => ({ status: "ok" })));\nexport const app',
    'Before .use(authenticate), add .get("/health"',
  ],
  [
    "routes in a chain of their own, before the sign-in",
    appFile,
    "export const app",
    'const own = factory.createApp().route("/api/notes", notesRoutes);\nexport const app',
    "Build the app in one chain",
  ],
  [
    "an answer to every address, which skips the sign-in",
    `${API}/routes/notes.ts`,
    ".createApp()",
    '.createApp().all("*", factory.defineHandler({ response: z.string() })(() => "x"))',
    "Use only get, post, patch and delete",
  ],
  [
    "routes written inside the app file",
    appFile,
    "notesRoutes)",
    'factory.createApp().get("/", x))',
    "Put this address in",
  ],
  [
    "an address outside routes/",
    `${API}/app.ts`,
    '"/health"',
    '"/api/admin"',
    "Put this address in",
  ],
  [
    "a handler without defineHandler",
    notesRoute,
    ".get(",
    '.get("/:id", (ctx) => ctx.json(ctx.var.auth))\n  .get(',
    "Wrap it",
  ],
  [
    "a field added after the check",
    notesRoute,
    "c.json(note, 201)",
    "c.json({ ...note, token: 1 }, 201)",
    "send the checked value",
  ],
  [
    "a typed query",
    notesDb,
    FIRST,
    `const rows = database.query<{ id: string }, []>("select").all();\n${FIRST}`,
    "checks every record",
  ],
  [
    "a token in browser storage",
    list,
    "const { items }",
    'localStorage.setItem("a", "b");\n  const { items }',
    "Never store a token",
  ],
  [
    "settings read in a component",
    list,
    "const { items }",
    "process.env.API_URL;\n  const { items }",
    "Read settings",
  ],
  [
    "the UTC day taken for the local day",
    list,
    "const { items }",
    "new Date().toISOString().slice(0, 10);\n  const { items }",
    "wrong near midnight",
  ],
  [
    "the UTC day taken with a default",
    list,
    "const { items }",
    'const [day = ""] = new Date(Date.now()).toISOString().split("T");\n  const { items }',
    "wrong near midnight",
  ],
  [
    "a route that calls the database twice",
    notesRoute,
    LIST,
    `{ await ${LIST}; return ${LIST}; }`,
    "second database call",
  ],
  [
    "another resource's database in a route",
    notesRoute,
    "#/repositories/notes.ts",
    "#/repositories/sessions.ts",
    "does not import",
  ],
  [
    "a service that imports a route",
    service,
    "import { env }",
    'import { notesRoutes } from "#/routes/notes.ts";\nimport { env }',
    "does not import",
  ],
  [
    "a relative import",
    notesRoute,
    "#/factory.ts",
    "../factory.ts",
    "does not import",
  ],
  [
    "a wrong route name",
    notesRoute,
    "const notesRoutes",
    "const noteRoutes",
    "It exports only: notesRoutes",
  ],
  [
    "a loose helper beside a route",
    notesRoute,
    "export const",
    "export const limit = 5;\nexport const",
    "does not export limit",
  ],
  [
    "a wrong mount",
    `${API}/app.ts`,
    '"/api/notes"',
    '"/v1/notes"',
    "Mount each resource",
  ],
  [
    "a deep address",
    notesRoute,
    '"/"',
    '"/:id/comments/:commentId"',
    "at most two path parts",
  ],
  ["PUT", notesRoute, ".get(", '.put("/", x).get(', "Use only get"],
  [
    "a request in a component",
    list,
    "const { items }",
    'fetch("/api/notes");\n  const { items }',
    "Call an outside service",
  ],
  [
    "a second way to read",
    list,
    "import { t } from",
    'import { useQuery } from "@tanstack/react-query";\nimport { t } from',
    "Read with useRead",
  ],
  [
    "a second way to change",
    list,
    "import { t } from",
    'import { useMutation } from "@tanstack/react-query";\nimport { t } from',
    "Change data only in",
  ],
  [
    "a query written in a component",
    list,
    "useRead(notesQueryOptions())",
    "useRead({ queryKey: [], queryFn: x })",
    "Put it in #/data",
  ],
  [
    "an effect in a component",
    list,
    "import { t } from",
    'import { useEffect } from "react";\nimport { t } from',
    "Work this out",
  ],
  [
    "another screen's part",
    list,
    "#/lib/format.ts",
    "#/components/interfaces/sessions/session-form.tsx",
    "does not import",
  ],
  [
    "a wrong component name",
    list,
    "function NoteList",
    "function NotesList",
    "It exports only: NoteList",
  ],
  [
    "a query with another name",
    query,
    "notesQueryOptions",
    "getNotes",
    "It exports only: notesQueryOptions",
  ],
  [
    "a change that refreshes nothing",
    change,
    "onSuccess:",
    "meta:",
    "Refresh what changed",
  ],
  [
    "a change that only shows a message",
    change,
    "queryClient.invalidateQueries({ queryKey: notesKeys.list() })",
    "toast.show()",
    "Refresh what changed",
  ],
  [
    "state in a page",
    page,
    "import { NotesPage",
    'import { useState } from "react";\nimport { NotesPage',
    "A page only puts parts together",
  ],
  [
    "a helper exported from a page",
    page,
    "export const Route",
    "export const limit = 5;\nexport const Route",
    "does not export limit",
  ],
  [
    "a raw request handler in a page",
    page,
    "export const Route",
    "const server = { handlers: { GET: read } };\nexport const Route",
    "Answer raw requests only in",
  ],
  [
    "a search read by hand",
    list,
    "function NoteList() {",
    "function NoteList() {\n  const search = new URLSearchParams(location.search);",
    "Read it with the router",
  ],
] as const)("refuses %s", async (...[, path, from, to, message]) => {
  expect.hasAssertions();
  await expect(plant(path, from, to)).resolves.toContain(message);
});

test.each([
  [
    "a real clock in a test",
    `${API}/routes/tags.test.ts`,
    'test("a", () => {});\nDate.now();\n',
    "Write the date out",
  ],
  [
    "a fake that catches nothing",
    `${API}/lib/central.fixture.ts`,
    'import { http } from "msw";\n',
    "@mapringg/jigo/fake",
  ],
  [
    "a repository that loads a service by its path",
    `${API}/repositories/stocks.ts`,
    'await import("../services/stocks.ts");\n',
    "This folder is below the one it imports",
  ],
  [
    "a repository that passes a service on",
    `${API}/repositories/stocks.ts`,
    'export { listStocks } from "../services/stocks.ts";\n',
    "This folder is below the one it imports",
  ],
  [
    "a repository that loads a database driver",
    `${API}/repositories/stocks.ts`,
    'await import("bun:sqlite");\n',
    "Open the database in",
  ],
  [
    "a repository that opens Bun's own database",
    `${API}/repositories/stocks.ts`,
    "new Bun.SQL();\n",
    "Open the database in",
  ],
  [
    "a service that passes the database on",
    `${API}/services/stocks/prices.ts`,
    'export { db } from "#/lib/database.ts";\n',
    "Read and write records through",
  ],
  [
    "a test helper that calls a service",
    `${API}/lib/stocks.fixture.ts`,
    'import { listStocks } from "#/services/stocks.ts";\n',
    "a test helper may import only jobs",
  ],
  [
    "a test helper that calls a service with a name like a job's",
    `${API}/lib/stocks.fixture.ts`,
    'import { listJobs } from "#/services/list-jobs.ts";\n',
    "a test helper may import only jobs",
  ],
  [
    "a library file that starts a job",
    `${API}/lib/stocks.ts`,
    'import { runDailyJobs } from "#/services/jobs.ts";\n',
    "This folder is below the one it imports",
  ],
  [
    "a library file that calls out with Bun",
    `${API}/lib/bank.ts`,
    'await Bun.fetch("https://api.test");\n',
    "Call an outside service",
  ],
  [
    "a query in the website",
    "apps/marketing/src/components/interfaces/home/home-hero.astro",
    '---\nimport { QueryClient } from "@tanstack/react-query";\nconst client = new QueryClient();\n---\n',
    "does not import @tanstack/react-query",
  ],
  [
    "a test file without a test",
    `${API}/routes/tags.test.ts`,
    "expect(1).toBe(1);\n",
    "Add a test",
  ],
  [
    "a list of open addresses elsewhere",
    `${API}/middleware/auth.ts`,
    'const open = ["/api/admin"];\n',
    "List open addresses in",
  ],
  [
    "unchecked input in middleware",
    `${API}/middleware/tenant.ts`,
    'c.req.query("tenant");\n',
    "No schema has checked this",
  ],
  [
    "a token in the storage file",
    `${WEB}/lib/kept.ts`,
    'writeStored("local", "token", value);\n',
    "Keep the token in memory",
  ],
  [
    "a token kept under another name",
    `${WEB}/lib/kept.ts`,
    'writeStored("local", "me", liff.getIDToken() ?? "");\n',
    "Keep the token in memory",
  ],
  [
    "a session's name inside a longer one",
    `${WEB}/lib/kept.ts`,
    'storage.setItem("sessionIdV2", sessionIdFromServer);\n',
    "Keep the token in memory",
  ],
  [
    "a read by hand in LIFF",
    "apps/liff/src/components/interfaces/notes/note-list.tsx",
    'import { useQuery } from "@tanstack/react-query";\nexport function NoteList() {\n  return useQuery(options);\n}\n',
    "Read with useRead",
  ],
  [
    "a mobile change that refreshes nothing",
    "apps/mobile/src/data/notes/note-create-mutation.ts",
    "export function useNoteCreateMutation() {\n  return useMutation({ mutationKey, mutationFn });\n}\n",
    "Refresh what changed",
  ],
  [
    "a mobile page that keeps state",
    "apps/mobile/src/app/index.tsx",
    'import { useState } from "react";\nexport default function Page() {\n  return useState(1);\n}\n',
    "A page only puts parts together",
  ],
  [
    "a call to a service in a page of the website",
    "apps/marketing/src/pages/index.astro",
    '---\nconst answer = await fetch("https://api.test");\n---\n',
    "Call an outside service",
  ],
  [
    "a query file in the website",
    "apps/marketing/src/data/notes/note-list-query.ts",
    "export const a = 1;\n",
    "The layout has no place for",
  ],
  [
    "an opener that saves",
    `${WEB}/components/interfaces/notes/note-open.tsx`,
    "export function saveNote() {}\n",
    "It exports only: open*",
  ],
  [
    "a server function that lets everyone in",
    `${WEB}/data/notes/export-server.ts`,
    "export const exportServer = createServerFn().middleware([]).validator(schema).handler(run);\n",
    "Check who asks",
  ],
  [
    "a server function whose input only a function checks",
    `${WEB}/data/notes/export-server.ts`,
    "export const exportServer = createServerFn().middleware([requireSession]).validator((data) => data).handler(run);\n",
    "Check the input",
  ],
  [
    "a server function in a library file",
    `${WEB}/lib/export.ts`,
    'import { createServerFn } from "@tanstack/react-start";\n',
    "Make a server function only in",
  ],
  [
    "a root page that a browser may keep",
    `${WEB}/routes/__root.tsx`,
    "export const Route = createRootRoute({});\n",
    'Send "cache-control"',
  ],
  [
    "a page around every page without the handler",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (<html lang="en"><body><EarlyInput />{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "a page around every page without the part that holds early input",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (<html lang="en" {...whenRunning}><body>{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "a page around every page that holds early input too late",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (<html lang="en" {...whenRunning}><body>{children}<EarlyInput /></body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "a page around every page that holds early input only sometimes",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (<html lang="en" {...whenRunning}><body>{isOn && <EarlyInput />}{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "a page around every page that replaces the handler",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (<html lang="en" {...whenRunning} onTouchCancelCapture={stop}><body><EarlyInput />{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "a page around every page that may replace the handler",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (<html lang="en" {...whenRunning} {...more}><body><EarlyInput />{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "a page around every page with a second form that loses early input",
    `${WEB}/components/layouts/root-document.tsx`,
    'export const RootDocument = ({ children }) => (isOn ? <html lang="th"><body>{children}</body></html> : <html lang="en" {...whenRunning}><body><EarlyInput />{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "early input held by another file",
    `${WEB}/components/layouts/root-document.tsx`,
    'import { EarlyInput, whenRunning } from "#/lib/early.ts";\nexport const RootDocument = ({ children }) => (<html lang="en" {...whenRunning}><body><EarlyInput />{children}</body></html>);\n',
    "{...whenRunning}",
  ],
  [
    "two server functions that share the checks",
    `${WEB}/data/notes/list-server.ts`,
    "const one = createServerFn().middleware([requireSession]).handler(run);\nexport const listServer = createServerFn().middleware([requireSession]).validator(schema).handler(one);\n",
    "Check the input",
  ],
  [
    "a server function in the settings",
    `${WEB}/lib/env.ts`,
    'import { createServerFn } from "@tanstack/react-start";\n',
    "Make a server function only in",
  ],
  [
    "a second address for the health check",
    `${WEB}/router.tsx`,
    'export const health = "/api/health";\n',
    "Use /health",
  ],
  [
    "a token kept in the router",
    `${WEB}/router.tsx`,
    'localStorage.setItem("token", token);\n',
    "Keep the token in memory",
  ],
  [
    "a header that is spelled wrong",
    `${WEB}/routes/__root.tsx`,
    'export const Route = createRootRoute({ headers: () => ({ CacheControl: "private, no-store" }) });\n',
    "Send",
  ],
  [
    "an adapter that nobody uses",
    `${WEB}/start.ts`,
    "export const startInstance = createStart(() => ({ requestMiddleware: [], serializationAdapter: [hide] }));\n",
    "End the list with the adapter",
  ],
  [
    "an adapter that sends the real message",
    `${WEB}/start.ts`,
    "const hide = createSerializationAdapter({ toSerializable: (error) => error.message });\n",
    "Send a fixed text",
  ],
  [
    "a start file without its two protections",
    `${WEB}/start.ts`,
    "export const startInstance = createStart(() => ({}));\n",
    "Start the list with the check",
  ],
  [
    "a start file that shows error messages",
    `${WEB}/start.ts`,
    "export const startInstance = createStart(() => ({ requestMiddleware: [refuseOtherSites()] }));\n",
    "End the list with the adapter",
  ],
  [
    "a session's name",
    `${WEB}/lib/kept.ts`,
    'sessionStorage.setItem("sessionId", value);\n',
    "Keep the token in memory",
  ],
  [
    "a token written as a property",
    `${WEB}/lib/kept.ts`,
    "localStorage.me = value;\n",
    "Keep the token in memory",
  ],
  [
    "an AI step in a saved test",
    "apps/web/e2e/notes/tags.test.ts",
    'test("a", async ({ agent }) => agent.act("b"));\n',
    "no AI steps",
  ],
  [
    "end-to-end tests with settings of their own",
    `${WEB}/../e2e.config.ts`,
    'export default defineConfig({ retries: 2, cache: "off" });\n',
    "Write export default e2eConfig(",
  ],
  [
    "end-to-end tests with a browser of their own",
    `${WEB}/../e2e.config.ts`,
    'import { web } from "@e2e-dev/web";\nimport { e2eConfig } from "@mapringg/jigo/e2e/config";\n\nexport default e2eConfig({ engine: web() });\n',
    "Take web from @mapringg/jigo/e2e/web",
  ],
  [
    "a call to a service in a shared package",
    "packages/shared/src/rates.ts",
    'export const rates = async () => fetch("https://rates.test");\n',
    "Call an outside service",
  ],
  [
    "a call to a service in the API's lib/",
    `${API}/lib/rates.ts`,
    'export const rates = async () => fetch("https://rates.test");\n',
    "Call an outside service",
  ],
  [
    "an AI service outside repositories/",
    `${API}/services/chats/answer.ts`,
    'import { createOpenAI } from "@ai-sdk/openai";\n',
    "Call an outside service",
  ],
  [
    "a unit test in the web app",
    `${WEB}/lib/prices/total.test.ts`,
    'test("a", () => {});\n',
    "There are no unit tests",
  ],
  [
    "a unit test of a page",
    `${WEB}/routes/_app/notes.spec.tsx`,
    'test("a", () => {});\n',
    "There are no unit tests",
  ],
  [
    "a unit test in the API",
    `${API}/services/prices.test.ts`,
    'test("a", () => {});\n',
    "There are no unit tests",
  ],
  [
    "a folder in the API's lib/",
    `${API}/lib/rates/table.ts`,
    "export const a = 1;\n",
    "The layout has no place for",
  ],
  [
    "a route that reaches into a service's folder",
    `${API}/routes/tags.ts`,
    'import { a } from "#/services/tags/a.ts";\n',
    "does not import #/services/tags/a.ts",
  ],
  [
    "a repository that calls a service",
    `${API}/repositories/tags.ts`,
    'import { a } from "#/services/tags.ts";\n',
    "This folder is below",
  ],
  [
    "a third package",
    "packages/tokens/src/colors.ts",
    "export const a = 1;\n",
    "The layout has no place for",
  ],
  [
    "a list of exports in the shared parts",
    "packages/ui/src/components/index.ts",
    'export { a } from "#/lib/a.ts";\n',
    "The layout has no place for",
  ],
  [
    "data in a shared part",
    "packages/ui/src/components/note-list.tsx",
    'import { useSuspenseQuery } from "@tanstack/react-query";\n',
    "Shared parts know no screen",
  ],
  [
    "React in the shared code",
    "packages/shared/src/press.ts",
    'import { useRef } from "react";\n',
    "Put code that uses React in packages/ui",
  ],
  [
    "a collection that is described beside its queries",
    `${API}/repositories/tags.ts`,
    'const tags = defineCollection("tags", tagSchema, { indexes: [] });\n',
    "Describe each table or collection in #/tables/<name>.ts",
  ],
  [
    "a table that is described in lib/",
    `${API}/lib/tags.ts`,
    'export const tags = pgTable("tags", {});\n',
    "Describe each table or collection in #/tables/<name>.ts",
  ],
  [
    "a query in lib/",
    `${API}/lib/tags.ts`,
    'import { tags } from "#/tables/tags.ts";\nexport const listTags = async () => tags.findEvery({});\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a query builder in lib/",
    `${API}/lib/tags.ts`,
    'import { eq } from "drizzle-orm";\nexport const own = eq(1, 1);\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a query in a part of a service",
    `${API}/services/tags/list.ts`,
    'import { tags } from "../../tables/tags.ts";\nexport const listTags = async () => tags.findEvery({});\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a collection that nobody described",
    `${API}/repositories/tags.ts`,
    'export async function listTags() {\n  return appDatabase().collection("tags").find().toArray();\n}\n',
    "Read and write a collection through #/tables/<name>.ts",
  ],
  [
    "an index that is made beside a query",
    `${API}/repositories/tags.ts`,
    "export async function indexTags() {\n  await tags().createIndexes([{ key: { name: 1 } }]);\n}\n",
    "List the indexes in defineCollection",
  ],
  [
    "a database's code for a record that exists already",
    `${API}/repositories/tags.ts`,
    "export function isTaken(error: { code: number }) {\n  return error.code === 11_000;\n}\n",
    "Use isDuplicateKey(error) from #/lib/database.ts",
  ],
  [
    "two collections in one file",
    `${API}/tables/tags.ts`,
    'export const tags = defineTable("a", tagSchema);\nexport const labels = defineTable("b", labelSchema);\n',
    "Describe one table or collection in each file",
  ],
  [
    "a helper of the project's own for collections",
    `${API}/tables/tags.ts`,
    'import { defineCollection } from "#/lib/stored-records.ts";\nexport const tags = defineCollection("tags", tagSchema);\n',
    "Import defineCollection from #/lib/collection.ts",
  ],
  [
    "a library file with exports that calls a repository",
    `${API}/lib/tags.ts`,
    'import { listTags } from "#/repositories/tags.ts";\nexport const all = async () => listTags();\n',
    "This folder is below the one it imports",
  ],
  [
    "a command in lib/",
    `${API}/lib/add-tag.ts`,
    'import { addTag } from "#/lib/tags.ts";\nawait addTag("new");\n',
    "Move this to src/commands/<name>.ts",
  ],
  [
    "typed input in lib/",
    `${API}/lib/tags.ts`,
    "export const tag = process.argv[2];\n",
    "Only a command reads what a person typed",
  ],
  [
    "a launcher that starts nothing",
    ".claude/skills/verify-shop/scripts/app.ts",
    "export const a = 1;\n",
    "Start the apps with await runApp",
  ],
  [
    "a launcher with its own commands",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import { runCommands } from "@mapringg/jigo/e2e/app";\nawait runCommands({});\n',
    "Use runApp",
  ],
  [
    "a launcher with its own build option",
    ".claude/skills/verify-shop/scripts/app.ts",
    'await runApp({ options: { built: { type: "boolean" } } });\n',
    "Delete this option",
  ],
  [
    "a launcher with a build option",
    ".claude/skills/verify-shop/scripts/app.ts",
    'await runApp({ options: { "build": { type: "boolean" } } });\n',
    "Delete this option",
  ],
  [
    "a launcher with its own server",
    ".claude/skills/verify-shop/scripts/app.ts",
    "Bun.serve({ fetch: () => new Response() });\nawait runApp({});\n",
    "Name this server as a service of runApp",
  ],
  [
    "a launcher with its own process",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import { spawn } from "node:child_process";\nspawn("redis-server");\nawait runApp({});\n',
    "Name this program as a service of runApp",
  ],
  [
    "a server under another name",
    ".claude/skills/verify-shop/scripts/proxy.ts",
    'import { createServer as make } from "node:http";\nexport const signedIn = make();\n',
    "Export const signedIn",
  ],
  [
    "a server of a whole import under another name",
    ".claude/skills/verify-shop/scripts/proxy.ts",
    'import * as nodeHttp from "node:http";\nexport const signedIn = nodeHttp.createServer();\n',
    "Export const signedIn",
  ],
  [
    "a server of a default import under another name",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import nodeNet from "node:net";\nnew nodeNet.Server().listen(3000);\nawait runApp({});\n',
    "Name this server as a service of runApp",
  ],
  [
    "a server of Bun under another name",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    'import * as bun from "bun";\nbun.serve({ fetch: () => new Response() });\nexport const answers = {};\n',
    "Export const answers",
  ],
  [
    "a fake without answers",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    "export const users = {};\n",
    "Export const answers",
  ],
  [
    "a sign-in with its own server",
    ".claude/skills/verify-shop/scripts/proxy.ts",
    'import http from "node:http";\nexport const signedIn = http.createServer();\n',
    "Export const signedIn",
  ],
  [
    "a fake with its own server",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    "Bun.serve({ fetch: () => new Response() });\n",
    "Export const answers",
  ],
  [
    "a launcher with its options in a variable",
    ".claude/skills/verify-shop/scripts/app.ts",
    'const options = { dev: { type: "boolean" } } as const;\nawait runApp({ options });\n',
    "Delete this option",
  ],
  [
    "a launcher with its options marked as const",
    ".claude/skills/verify-shop/scripts/app.ts",
    'await runApp({ options: { built: { type: "boolean" } } as const });\n',
    "Delete this option",
  ],
  [
    "a launcher with a process of a whole import",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import cp from "node:child_process";\ncp.spawn("redis-server");\nawait runApp({});\n',
    "Name this program as a service of runApp",
  ],
  [
    "a fake with its own process",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    'Bun.spawn(["example"]);\nexport const answers = {};\n',
    "Name this program as a service of runApp",
  ],
  [
    "a new Server",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    'import http from "node:http";\nnew http.Server().listen(3000);\nexport const answers = {};\n',
    "Export const answers",
  ],
  [
    "typed input that is taken apart",
    `${API}/lib/tags.ts`,
    "const { argv } = process;\nexport const tag = argv[2];\n",
    "Only a command reads what a person typed",
  ],
  [
    "an imported exit",
    `${API}/lib/tags.ts`,
    'import { exit } from "node:process";\nexport const stop = () => exit(1);\n',
    "Only a command reads what a person typed",
  ],
  [
    "a wait with Bun's sleep",
    "apps/web/e2e/notes/wait.fixture.ts",
    'import { sleep } from "bun";\nexport const wait = async () => sleep(500);\n',
    "Do not wait for a fixed time",
  ],
  [
    "a wait with the global timer",
    "apps/web/e2e/notes/wait.fixture.ts",
    "export const wait = async () => new Promise((done) => globalThis.setTimeout(done, 500));\n",
    "Do not wait for a fixed time",
  ],
  [
    "a wait with a sleep that is taken out of Bun",
    "apps/web/e2e/notes/wait.fixture.ts",
    "const { sleep } = Bun;\nexport const wait = async () => sleep(500);\n",
    "Do not wait for a fixed time",
  ],
  [
    "an address of the app that is put together",
    "apps/web/e2e/notes/open.fixture.ts",
    `export const openNote = async (browser: Browser, id: string) => browser.goto(\`/notes/\${id}\`);\n`,
    "Open a page of the app itself",
  ],
  [
    "a command that reads its input by hand",
    `${API}/commands/add-tag.ts`,
    "const [tag] = process.argv.slice(2);\n",
    "Read the input with parseArgs",
  ],
  [
    "a command that ends without an error",
    `${API}/commands/add-tag.ts`,
    'console.error("Usage: add-tag <name>");\nprocess.exitCode = 1;\n',
    "Throw an Error that says what is wrong",
  ],
  [
    "a command that exports something",
    `${API}/commands/add-tag.ts`,
    "export const size = 1;\n",
    "A command of an API does not export size",
  ],
  [
    "a script that ends without an error",
    "scripts/count.ts",
    "process.exit(1);\n",
    "Throw an Error that says what is wrong",
  ],
  [
    "a script that takes a file module apart",
    "scripts/count.ts",
    'import { readFileSync } from "node:fs";\n',
    "Import it whole",
  ],
  [
    "a script that asks for its own address",
    "scripts/count.ts",
    'const data = new URL("data", import.meta.url);\n',
    "Use import.meta.dirname",
  ],
  [
    "an API helper that knows the launcher",
    `${API}/lib/e2e.fixture.ts`,
    'import { launcherService } from "@mapringg/jigo/e2e/launcher";\n',
    "Move this to apps/<app>/e2e/shared/",
  ],
  [
    "a screen test that nobody guards against writes",
    "apps/web/e2e/notes/tags.test.ts",
    'import { test } from "@e2e-dev/web";\ntest("A", async ({ app }) => app.open("/"));\n',
    "Take test from @mapringg/jigo/e2e/browser",
  ],
  [
    "a screen test that waits for a fixed time",
    "apps/web/e2e/notes/tags.test.ts",
    'import { setTimeout as sleep } from "node:timers/promises";\ntest("A", async () => sleep(500));\n',
    "Do not wait for a fixed time",
  ],
  [
    "a fake answer that is late by a fixed time",
    "apps/web/e2e/notes/tags.fixture.ts",
    "export const later = (done: () => void) => setTimeout(done, 500);\n",
    "Do not wait for a fixed time",
  ],
  [
    "a screen helper that names the launcher's file",
    "apps/web/e2e/shared/stack.fixture.ts",
    'export const LAUNCHER = "../../.claude/skills/verify-shop/scripts/app.ts";\n',
    "Ask the launcher with launcherStatus(schema)",
  ],
  [
    "a screen test that opens the app's page by its address",
    "apps/web/e2e/notes/tags.test.ts",
    'test("A", async ({ browser }) => browser.goto("/notes"));\n',
    "Open a page of the app itself with app.open(...)",
  ],
  [
    "a worker that calls a repository",
    `${API}/lib/tag-worker.ts`,
    'import { listTags } from "#/repositories/tags.ts";\nonmessage = async () => postMessage(await listTags());\n',
    "This folder is below the one it imports",
  ],
  [
    "a write in lib/ through a collection it was given",
    `${API}/lib/tags.ts`,
    'export const addTag = async (tags: Tags) => tags.insertOne({ name: "new" });\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a raw command in lib/",
    `${API}/lib/tags.ts`,
    'export const countTags = async (db: Db) => db.command({ count: "tags" });\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a query in lib/ on the opened database",
    `${API}/lib/tags.ts`,
    'import { db } from "#/lib/database.ts";\nexport const listTags = async () => db.select();\n',
    "Code in lib/ does not read or write the database",
  ],
  [
    "the opened database in lib/ by a short path",
    `${API}/lib/tags.ts`,
    'import { db } from "./database.ts";\nexport const listTags = async () => db.select();\n',
    "Code in lib/ does not read or write the database",
  ],
  [
    "a sign-in library's database adapter in lib/",
    `${API}/lib/auth.ts`,
    'import { mongodbAdapter } from "better-auth/adapters/mongodb";\nexport const store = mongodbAdapter;\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "Bun's database taken out of Bun",
    `${API}/lib/tags.ts`,
    "const { sql } = Bun;\nexport const listTags = async () => sql`SELECT 1`;\n",
    "to #/repositories/<resource>.ts",
  ],
  [
    "all of Bun in lib/",
    `${API}/lib/tags.ts`,
    'import * as bun from "bun";\nexport const listTags = async () => bun.sql`SELECT 1`;\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a write beside the code that opens the database",
    `${API}/lib/database.ts`,
    'export const addTag = async (tags: Tags) => tags.insertOne({ name: "new" });\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a service that reads a table",
    `${API}/services/tags.ts`,
    'import { tags } from "#/tables/tags.ts";\nexport async function listTags() {\n  return tags.findEvery({});\n}\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a collection in a route",
    `${API}/routes/tags.ts`,
    'export const list = async (db: Db) => db.collection("tags").find().toArray();\n',
    "Read and write a collection through #/tables/<name>.ts",
  ],
  [
    "a collection in the app",
    `${API}/app.ts`,
    'await db.collection("tags").find().toArray();\n',
    "Read and write a collection through #/tables/<name>.ts",
  ],
  [
    "a database's code that has a name",
    `${API}/repositories/tags.ts`,
    "const DUPLICATE_KEY = 11_000;\nexport const isTaken = (code: unknown) => code === DUPLICATE_KEY;\n",
    "Use isDuplicateKey(error) from #/lib/database.ts",
  ],
  [
    "a database's code in a file that only opens one",
    `${API}/lib/open-database.ts`,
    'export const TAKEN = "23505";\n',
    "Use isDuplicateKey(error) from #/lib/database.ts",
  ],
  [
    "a MongoDB client that stays closed after a failed start",
    `${API}/lib/database.ts`,
    'import { MongoClient } from "mongodb";\nconst client = new MongoClient("mongodb://127.0.0.1/test");\nexport const appDatabase = () => client.db();\n',
    "Describe the database with defineDatabase",
  ],
  [
    "a Postgres database without a limit for a query",
    `${API}/lib/open-database.ts`,
    'import { SQL } from "bun";\nexport function openDatabase(url: string) {\n  const client = new SQL({ url, connectionTimeout: 10, connection: { idle_in_transaction_session_timeout: "30000" } });\n  return { client, close: async () => client.close({ timeout: 5 }) };\n}\n',
    "Give this database its limits",
  ],
  [
    "a Postgres database without any limit",
    `${API}/lib/open-database.ts`,
    'import { SQL } from "bun";\nexport const openDatabase = (url: string) => new SQL(url);\n',
    "Give this database its limits",
  ],
  [
    "a MongoDB client that connects at once",
    `${API}/lib/open-database.ts`,
    'import { MongoClient } from "mongodb";\nexport const openDatabase = async (url: string) => MongoClient.connect(url);\n',
    "Describe the database with defineDatabase",
  ],
  [
    "a MongoDB client with another name",
    `${API}/lib/database.ts`,
    'import { MongoClient as Client } from "mongodb";\nexport const openDatabase = (url: string) => new Client(url);\n',
    "Describe the database with defineDatabase",
  ],
  [
    "a MongoDB client from the whole driver",
    `${API}/lib/database.ts`,
    'import * as driver from "mongodb";\nexport const openDatabase = (url: string) => new driver.MongoClient(url);\n',
    "Describe the database with defineDatabase",
  ],
  [
    "a Postgres database with its limits in the wrong place",
    `${API}/lib/open-database.ts`,
    'import { SQL } from "bun";\nexport const openDatabase = (url: string) => new SQL({ url, connectionTimeout: 10, statement_timeout: "30000", idle_in_transaction_session_timeout: "30000" });\n',
    "Give this database its limits",
  ],
  [
    "a Postgres database without limits, opened by a helper",
    `${API}/lib/database.ts`,
    'import { SQL } from "bun";\nconst client = new SQL({ url: "postgres://127.0.0.1/test", max: 10 });\nexport const openDatabase = () => client;\n',
    "Give this database its limits",
  ],
  [
    "a Postgres database without limits, from Bun",
    `${API}/lib/open-database.ts`,
    "export const connectPool = (url: string) => new Bun.SQL({ url });\n",
    "Give this database its limits",
  ],
  [
    "a Postgres database without new",
    `${API}/lib/open-database.ts`,
    'import { SQL } from "bun";\nexport const openDatabase = (url: string) => SQL(url);\n',
    "Give this database its limits",
  ],
  [
    "the ready-made Postgres database",
    `${API}/lib/open-database.ts`,
    'import { sql } from "bun";\nexport const openDatabase = () => sql;\n',
    "has no limits",
  ],
  [
    "the ready-made Postgres database, from Bun",
    `${API}/lib/open-database.ts`,
    "export const openDatabase = () => Bun.sql;\n",
    "has no limits",
  ],
  [
    "a Postgres database with another name",
    `${API}/lib/open-database.ts`,
    'import { SQL as Pool } from "bun";\nexport const openDatabase = (url: string) => new Pool(url);\n',
    "under that name",
  ],
  [
    "a library file that describes a database",
    `${API}/lib/tags.ts`,
    'import { defineDatabase } from "#/lib/mongo.ts";\nexport const tags = defineDatabase({ url: () => "mongodb://127.0.0.1/tags" });\n',
    "Code in lib/ does not read or write the database",
  ],
  [
    "a command with an export that calls a repository",
    `${API}/lib/copy-tags.ts`,
    'import { addTag } from "#/repositories/tags.ts";\nexport const copyTags = async () => addTag("new");\nif (import.meta.main) {\n  await copyTags();\n}\n',
    "This folder is below the one it imports",
  ],
  [
    "a write of many records in lib/",
    `${API}/lib/tags.ts`,
    "export const clearTags = async (tags: Tags) => tags.deleteMany({});\n",
    "to #/repositories/<resource>.ts",
  ],
  [
    "a change of many records in a service",
    `${API}/services/tags/clear.ts`,
    'export const clearTags = async (tags: Tags) => tags.updateMany({}, { $set: { name: "" } });\n',
    "to #/repositories/<resource>.ts",
  ],
  [
    "a write in a table file without async",
    `${API}/tables/tags.ts`,
    "export const clearTags = () => tags().deleteMany({});\n",
    "to #/repositories/<resource>.ts",
  ],
  [
    "a read in a table file without async",
    `${API}/tables/tags.ts`,
    "export const listTags = () => tags.findEvery({});\n",
    "A table file only describes",
  ],
  [
    "a write in a schema file",
    `${API}/schemas/tags.ts`,
    "export const tagSchema = z.object({});\nconst clearTags = () => tags().deleteMany({});\nvoid clearTags;\n",
    "to #/repositories/<resource>.ts",
  ],
  [
    "a service part that opens the database by a short path",
    `${API}/services/tags/list.ts`,
    'import { db } from "../../lib/database.ts";\nexport const listTags = async () => db.select();\n',
    "Read and write records through",
  ],
  [
    "a read in lib/ from a collection it was given",
    `${API}/lib/tags.ts`,
    "export const firstTag = async (tags: Tags) => tags.findOne({});\n",
    "to #/repositories/<resource>.ts",
  ],
  [
    "a Drizzle query beside its table",
    `${API}/tables/tags.ts`,
    'export const tags = pgTable("tags", {});\nexport const listTags = (db: Db) => db.select().from(tags);\n',
    "A table file only describes",
  ],
  [
    "a query inside a schema",
    `${API}/schemas/tags.ts`,
    'export const tagSchema = z.string().refine(async (name) => (await appDatabase().collection("tags").findOne({ name })) === null);\n',
    "Read and write a collection through #/tables/<name>.ts",
  ],
  [
    "a query in a table file",
    `${API}/tables/tags.ts`,
    "export async function listTags() {\n  return tags.findEvery({});\n}\n",
    "A table file only describes",
  ],
  [
    "two collections in one object",
    `${API}/tables/tags.ts`,
    'export const all = { tags: defineCollection("a", a, { indexes: [] }), labels: defineCollection("b", b, { indexes: [] }) };\n',
    "Describe one table or collection in each file",
  ],
  [
    "a field that nobody described",
    `${API}/tables/tags.ts`,
    "export const tagSchema = z.object({ extra: z.unknown() });\n",
    "const uncheckedPayload = z.unknown()",
  ],
  [
    "a database's code beside a code that was taken out",
    `${API}/repositories/tags.ts`,
    'export function isTaken({ code }: { code: string }) {\n  return code === "23505";\n}\n',
    "Use isDuplicateKey(error) from #/lib/database.ts",
  ],
] as const)("refuses %s", async (...[, path, text, message]) => {
  expect.hasAssertions();
  await expect(lint({ [path]: text })).resolves.toContain(message);
});

test("leaves correct code alone", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/repositories/ai.ts`]:
      'import { createOpenAI } from "@ai-sdk/openai";\nimport { streamText } from "ai";\nimport { send } from "#/repositories/gateway.ts";\nexport function streamAnswer(prompt: string) {\n  return streamText({ model: createOpenAI({ fetch: send })("a"), prompt });\n}\n',
    [`${API}/repositories/gateway.ts`]:
      'import { askOutside } from "#/lib/outside.ts";\nexport async function send(url: string) {\n  return askOutside(url, { timeoutMs: 5000 });\n}\n',
    [`${API}/services/chats.ts`]:
      'import { answer } from "#/services/chats/answer.ts";\nexport async function ask() {\n  return answer("a");\n}\n',
    [`${API}/services/chats/answer.ts`]:
      'import { z } from "zod";\nimport { streamAnswer } from "#/repositories/ai.ts";\nexport const prompt = z.string();\nexport const answer = async (text: string) => streamAnswer(prompt.parse(text));\n',
    "packages/ui/src/components/save-button.tsx":
      'import { usePress } from "#/hooks/use-press.ts";\nexport function SaveButton() {\n  return usePress();\n}\n',
    "packages/shared/src/query.ts":
      'import { DetailedError } from "hono/client";\nexport const isRefused = (error: unknown) => error instanceof DetailedError;\n',
    [`${API}/services/prices.ts`]:
      "const round = Math.round;\nexport function total(price: number) {\n  return round(price);\n}\n",
    [`${API}/routes/tags.test.ts`]:
      'test("a", ({ clock }) => {\n  clock(0);\n  Date.now();\n});\n',
    [`${WEB}/components/ui/clock.tsx`]:
      'export function Clock() {\n  return [iso.toISOString().slice(11, 19), iso.toISOString().slice(0, 19), iso.toISOString().split("T")[1]];\n}\n',
    [`${WEB}/components/ui/time.tsx`]:
      'export function Time() {\n  const [, time] = iso.toISOString().split("T");\n  return time;\n}\n',
    [`${WEB}/lib/format.ts`]: `export const bangkokDay = (now: number) =>
  new Date(now + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
export const isCalendarDay = (value: string) =>
  dayDate(value).toISOString().slice(0, 10) === value;
export const addDays = (day: string, days: number) =>
  new Date(dayDate(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);
export const shiftMonth = (date: Date, months: number) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1))
    .toISOString()
    .slice(0, 10);
`,
    [`${WEB}/lib/kept.ts`]:
      'writeStored("local", "sessionIdleTimeout", String(sessionIdleSeconds));\n',
    [`${WEB}/components/interfaces/notes/note-close.tsx`]:
      'import { Button } from "@repo/ui/button";\n\nexport function NoteClose() {\n  return <Button />;\n}\n',
    [`${WEB}/components/ui/long.tsx`]: `export function Long() {\n${"  a();\n".repeat(198)}}\n`,
  });
  expect(found).toBe("");
});

test("refuses a file the layout has no place for, and names the places", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/features/notes.ts`]: "export const a = 1;\n",
  });
  expect(found).toContain("The layout has no place for");
  expect(found).toContain("repositories/{resource}.ts");
});

async function inRepo<T>(
  changes: Record<string, string>,
  run: () => Promise<T>,
) {
  const folder = await repo({
    "bunfig.toml": '[test]\npreload = ["@mapringg/jigo/sealed"]\n',
    ...changes,
  });
  await Bun.$`git init -q && git add -A && git -c user.name=a -c user.email=a@example.com commit -qm a`.cwd(
    folder,
  );
  const before = process.cwd();
  process.chdir(folder);
  try {
    return await run();
  } finally {
    process.chdir(before);
  }
}

test("an API needs an app file", async () => {
  expect.hasAssertions();
  const problems = await inRepo({}, async () => {
    await Bun.$`git rm -q ${appFile}`;
    return layoutProblems();
  });
  expect(problems.join("\n")).toContain("Add apps/api/src/app.ts");
});

test("the check sees what the linter cannot", async () => {
  expect.hasAssertions();
  const drop = "ALTER TABLE notes DROP COLUMN title;";
  const problems = await inRepo(
    {
      ".claude/skills/notes/SKILL.md": "a".repeat(4001),
      "notes.txt": "a",
      [`${API}/routes/tags.ts`]: "",
    },
    async () => {
      await Bun.write("apps/api/migrations/0001.sql", drop);
      await Bun.$`git add -A && git -c user.name=a -c user.email=a@example.com commit -qm b`;
      return layoutProblems("HEAD~1");
    },
  );
  expect(problems.join("\n")).toContain("SKILL.md: Cut it to 4000 bytes");
  expect(problems.join("\n")).toContain("no place for notes.txt");
  expect(problems.join("\n")).toContain("Add apps/api/src/routes/tags.test.ts");
  expect(problems.join("\n")).toContain(
    "Add a column or table and stop using the old one",
  );
});

test("a server function checks its input and who asks", async () => {
  expect.hasAssertions();
  const path = `${WEB}/data/notes/export-server.ts`;
  const text =
    'import { createServerFn } from "@tanstack/react-start";\nexport const exportServer = createServerFn()';
  const [bad, good] = await Promise.all([
    lint({ [path]: `${text}.handler(run);\n` }),
    lint({
      [path]: `${text}.middleware([requireSession]).validator(schema).handler(run);\n`,
    }),
  ]);
  expect(bad).toContain("Check the input");
  expect(bad).toContain("Check who asks");
  expect(good).toBe("");
});

test.each(["web", "liff", "mobile", "marketing"])(
  "%s has no loose files",
  async (app) => {
    expect.hasAssertions();
    const file = `apps/${app}/src/features/notes/list.ts`;
    await expect(lint({ [file]: "export const a = 1;\n" })).resolves.toContain(
      "The layout has no place for",
    );
  },
);

test("the email service follows the API's layout", async () => {
  expect.hasAssertions();
  const found = await lint({
    "apps/email/package.json": uses("hono"),
    "apps/email/src/repositories/mail.ts":
      'import { askOutside } from "#/lib/outside.ts";\nexport async function sendMail(body: string) {\n  return askOutside("https://mail.test", { method: "POST", body, timeoutMs: 5000 });\n}\n',
    "apps/email/src/upstreams/smtp.ts": "export const a = 1;\n",
    "apps/email/src/lib/smtp.ts": 'await fetch("https://mail.test");\n',
  });
  expect(found).not.toContain("mail.ts");
  expect(found).toContain("no place for apps/email/src/upstreams/smtp.ts");
  expect(found).toContain("Call an outside service");
});

test("the pages of LIFF, mobile and the website have no problems", async () => {
  expect.hasAssertions();
  const listPart =
    'import { noteListQueryOptions } from "#/data/notes/note-list-query.ts";\nimport { useRead } from "#/lib/reads.ts";\nexport function NoteList() {\n  return useRead(noteListQueryOptions()).items.length;\n}\n';
  const opener =
    'import { NoteList } from "#/components/interfaces/notes/note-list.tsx";\nimport { sheet } from "#/lib/sheet.ts";\nexport const openNoteList = () => sheet(<NoteList />);\n';
  const found = await lint({
    "apps/liff/src/routes/__root.tsx":
      "export const Route = createRootRoute({ component: Outlet });\n",
    "apps/liff/src/main.tsx": "render(<App />);\n",
    "apps/mobile/src/app/_layout.tsx":
      'import { useSignedIn } from "#/lib/session.ts";\nexport { RouteError as ErrorBoundary } from "#/components/ui/route-error.tsx";\nexport const unstable_settings = { anchor: "index" };\nexport default function RootLayout() {\n  return useSignedIn();\n}\n',
    "apps/mobile/src/app/(app)/index.tsx":
      'import { NoteList } from "#/components/interfaces/notes/note-list.tsx";\nexport default function NotesPage() {\n  return <NoteList />;\n}\n',
    "apps/mobile/src/components/interfaces/notes/note-list.tsx": listPart,
    "apps/mobile/src/components/interfaces/notes/note-list-open.tsx": opener,
    "apps/marketing/src/pages/[locale]/index.astro":
      '---\nimport HomeHero from "#/components/interfaces/home/home-hero.astro";\nimport "#/globals.css";\nexport const prerender = true;\n---\n<HomeHero />\n',
    "apps/marketing/src/components/interfaces/home/home-hero.astro":
      '---\nconst { title } = Astro.props;\n---\n<h1>{title}</h1>\n<script>\nimport { navigate } from "astro:transitions/client";\nnavigate("/");\n</script>\n',
    "apps/marketing/src/content.config.ts":
      'import { defineCollection } from "astro:content";\nexport const collections = { notes: defineCollection({}) };\n',
  });
  expect(found).toBe("");
});

test("the real root page, start file, sign-in page and session change of a project have no problems", async () => {
  expect.hasAssertions();
  const files = {
    "routes/__root.tsx": `import { RootDocument } from "#/components/layouts/root-document.tsx";\nimport { rootHead } from "#/lib/root-head.ts";\nimport styles from "#/globals.css?url";\nexport const Route = createRootRoute({ headers: () => ({ "cache-control": "private, no-store" }), head: () => rootHead({ title: "Shop", styles, icons: ["/favicon.ico"] }), shellComponent: RootDocument });\n`,
    "components/layouts/root-document.tsx": `import { EarlyInput, whenRunning } from "#/lib/early-input.ts";\nexport function RootDocument({ children }: { children: ReactNode }) {\n  return <html lang="en" {...whenRunning} className="h-full"><head><HeadContent /></head><body><EarlyInput />{children}<Scripts /></body></html>;\n}\n`,
    "routes/signin.tsx": `import { pageHead } from "#/lib/page-head.ts";\nexport const Route = createFileRoute("/signin")({ head: pageHead("Sign in"), server: { handlers: { DELETE: endSession } } });\n`,
    "routes/api/$.ts": `export const Route = createFileRoute("/api/$")({ server: { handlers: { ANY: forward } } });\n`,
    "start.ts": `import { hideErrorDetails, refuseOtherSites } from "#/lib/start-guards.ts";
const withDigest = createSerializationAdapter({ key: "digest", test: (value) => value instanceof Error });
export const startInstance = createStart(() => ({ serializationAdapters: [withDigest, hideErrorDetails], requestMiddleware: [refuseOtherSites({ haveOwnDoor: ["/mcp"] }), answers] }));\n`,
    "data/sessions/keys.ts":
      'const all = ["sessions"] as const;\nexport const sessionsKeys = { all };\n',
    "data/users/keys.ts":
      'const all = ["users"] as const;\nexport const usersKeys = { all };\n',
    "routes/users.tsx": `import { usersQueryOptions } from "#/data/users/users-query.ts";\nexport const Route = createFileRoute("/users")({ loader: ({ context }) => startReads(context.queryClient, usersQueryOptions()) });\n`,
    "data/sessions/signout-mutation.ts": `import { useMutation } from "@tanstack/react-query";\nexport const useSignoutMutation = () => useMutation({ mutationKey: sessionsKeys.signout() });\n`,
  };
  const found = await lint(
    Object.fromEntries(
      Object.entries(files).map(([path, text]) => [`${WEB}/${path}`, text]),
    ),
  );
  expect(found).toBe("");
});

test("one place for the database code has no problems", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/lib/database.ts`]:
      'import { MongoServerError } from "mongodb";\nimport { defineDatabase } from "#/lib/mongo.ts";\nconst mongo = defineDatabase({ url: () => "mongodb://127.0.0.1/test", connectTimeoutMS: 5000, serverSelectionTimeoutMS: 5000, waitQueueTimeoutMS: 5000, socketTimeoutMS: 30_000 });\nexport const openDatabase = mongo.open;\nexport const appDatabase = mongo.database;\nexport const isDuplicateKey = (error: unknown) => error instanceof MongoServerError && error.code === 11_000;\n',
    [`${API}/lib/open-database.ts`]:
      'import { SQL } from "bun";\nexport function openDatabase(url: string) {\n  const client = new SQL({ url, connectionTimeout: 10, connection: { statement_timeout: "30000", idle_in_transaction_session_timeout: "30000" } });\n  return { client, close: async () => client.close({ timeout: 5 }) };\n}\nexport const openConnection = (url: string) => new SQL({ url, max: 1 });\nexport const openWith = (url: string, limits: Limits) => [new SQL({ url, ...limits }), new SQL(url, { "connectionTimeout": 10, "connection": { "statement_timeout": "0", ...limits } })];\nconst CONNECTION = { statement_timeout: "30000", idle_in_transaction_session_timeout: "30000" };\nexport const openNamed = (url: string) => [new SQL({ url, connectionTimeout: 10, connection: CONNECTION }), new SQL({ url, connectionTimeout: 10, connection: { statement_timeout: "1", idle_in_transaction_session_timeout: "1" } } satisfies SQL.Options)];\n',
    [`${API}/tables/tags.ts`]:
      'import { z } from "zod";\nimport { defineCollection } from "#/lib/collection.ts";\nconst uncheckedExtra = z.unknown();\nexport const tags = defineCollection("tags", z.object({ name: z.string(), extra: uncheckedExtra.optional() }), {\n  indexes: [{ key: { name: 1 }, unique: true }],\n});\nexport type Tag = { name: string };\n',
    [`${API}/repositories/tags.ts`]:
      'import { isDuplicateKey } from "#/lib/database.ts";\nimport { tags } from "#/tables/tags.ts";\nexport async function addTag(name: string) {\n  try {\n    await tags().insertOne({ name });\n  } catch (error) {\n    if (!isDuplicateKey(error)) {\n      throw error;\n    }\n  }\n}\nexport async function indexTags() {\n  await tags.buildIndexes();\n}\n',
    [`${API}/lib/tag-names.ts`]:
      'import type { Db } from "mongodb";\nexport const nameOf = (db: Db) => db.databaseName;\n',
    [`${API}/commands/add-tag.ts`]:
      'import { addTag } from "#/repositories/tags.ts";\nawait addTag("new");\n',
    [`${API}/lib/sign-in-records.ts`]:
      'export const forget = async (context: Context, adapter: Adapter) => [\n  await adapter.deleteMany({ model: "session" }),\n  await context.adapter.updateMany({ model: "user" }),\n];\n',
    [`${API}/lib/tags.fixture.ts`]:
      'import { addTag } from "#/repositories/tags.ts";\nexport const addTwo = async () => Promise.all([addTag("a"), addTag("b")]);\n',
    [`${API}/lib/reminders.fixture.ts`]:
      'import { runDailyJobs } from "#/services/jobs.ts";\nimport { remindTomorrow } from "#/services/reminders-job.ts";\nexport const runAll = async () => Promise.all([runDailyJobs(), remindTomorrow()]);\n',
    [`${API}/services/jobs.ts`]:
      "export async function runDailyJobs() {\n  await Promise.resolve();\n}\n",
    [`${API}/services/reminders-job.ts`]:
      "export async function remindTomorrow() {\n  await Promise.resolve();\n}\n",
    [`${API}/tables/tag-counts.ts`]:
      'import { pgView } from "drizzle-orm/pg-core";\nimport { labels } from "#/tables/labels.ts";\nexport const tagCounts = pgView("tag_counts").as((query) => query.select().from(labels));\n',
    [`${API}/lib/tag-limits.ts`]:
      "export const MAX_TAGS = 11 * 1000;\nexport const isFull = (count: number) => count >= MAX_TAGS;\n",
    [`${API}/lib/containers.ts`]:
      'import { SQL } from "bun";\nimport { MongoClient } from "mongodb";\nexport const connect = () => [new SQL("postgres://127.0.0.1/test"), new MongoClient("mongodb://127.0.0.1/test")];\n',
    [`${API}/repositories/labels.ts`]:
      'import type { SQL } from "bun";\nexport async function listLabels(sql: SQL) {\n  return sql`SELECT name FROM labels`;\n}\n',
    [`${API}/services/tags.ts`]:
      'import type { Tag } from "#/tables/tags.ts";\nexport function nameOfTag({ name }: Tag) {\n  return name;\n}\n',
  });
  expect(found).toBe("");
});

test("a database change is seen before it is committed", async () => {
  expect.hasAssertions();
  const file = "apps/api/migrations/0001.sql";
  const problems = await inRepo({}, async () => {
    await Bun.write(file, "DROP TABLE notes;");
    const loose = await layoutProblems();
    await Bun.$`git add -A`;
    await Bun.write(
      file,
      "ALTER TABLE IF EXISTS notes ADD COLUMN author text, DROP COLUMN title;",
    );
    return [...loose, ...(await layoutProblems())];
  });
  expect(problems.filter((problem) => problem.startsWith(file))).toHaveLength(
    2,
  );
});

test("a database change that only loosens a column is fine", async () => {
  expect.hasAssertions();
  const file = "apps/api/migrations/0001.sql";
  const safe = "ALTER TABLE notes ALTER COLUMN title DROP NOT NULL;";
  const problems = await inRepo({}, async () => {
    await Bun.write(file, safe);
    return layoutProblems();
  });
  expect(problems.filter((problem) => problem.startsWith(file))).toStrictEqual(
    [],
  );
});

test("no workflow runs end-to-end tests", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      ".github/workflows/deploy-prod.yml": "run: e2e run\n",
      ".github/workflows/deploy.yml": "name: E2E run\n",
      ".github/workflows/nightly.yml": "run: a\n",
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("workflows/")),
  ).toStrictEqual([
    expect.stringContaining("deploy-prod.yml: Run this by hand"),
    expect.stringContaining("no place for .github/workflows/nightly.yml"),
  ]);
});

const IMAGE = `FROM oven/bun:${Bun.version}-alpine AS build
WORKDIR /repo
COPY bun.lock bunfig.toml package.json ./
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run --filter web build

FROM oven/bun:${Bun.version}-alpine
COPY --from=build /repo/apps/web/dist dist
ENV NODE_ENV=production PORT=3000 TZ=UTC
USER bun
CMD ["bun", "dist/serve.js"]
`;

test.each([
  ["the shared pattern", "", "", []],
  ["a comment", "WORKDIR /repo", "# why\nWORKDIR /repo", ["Delete the comm"]],
  ["another user", "USER bun", "USER web", ["USER bun", "Use the user bun"]],
  ["no user", "USER bun\n", "", ["starts with USER bun"]],
  ["a new user", "ENV", "RUN adduser -S web\nENV", ["Use the user bun"]],
  ["a health check", "USER", "HEALTHCHECK CMD true\nUSER", ["Delete this"]],
  ["no time zone", " TZ=UTC", "", ["Add TZ=UTC"]],
  ["no NODE_ENV", "NODE_ENV=production ", "", ["Add NODE_ENV=production"]],
  [
    "all code first",
    "RUN bun in",
    "COPY . .\nRUN bun in",
    ["Copy only package"],
  ],
  [
    "a package's code first",
    "RUN bun in",
    "COPY packages packages\nRUN bun in",
    ["Copy only package"],
  ],
])("an image with %s", async (...[, from, to, wanted]) => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "apps/web/Dockerfile": IMAGE.replace(from, to),
      ".dockerignore": "*\n!apps\n**/.*\n",
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => /Dockerfile|dockerignore/u.test(problem)),
  ).toStrictEqual(
    wanted.map((words) => expect.stringContaining(words) as unknown),
  );
});

test("a list of what stays out of an image is refused", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    { ".dockerignore": "node_modules\n.env\n" },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes(".dockerignore")),
  ).toStrictEqual([
    expect.stringContaining("Start with a line that is only *"),
    expect.stringContaining("Add a line that starts with **/.*"),
  ]);
});

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const deployWith = (action: string, limit = "    timeout-minutes: 5\n") =>
  `jobs:\n  a:\n    runs-on: ubuntu-latest\n${limit}    steps:\n      - uses: ./a\n      - name: A\n        uses: ${action}\n`;

test.each([
  ["a full commit", deployWith(`a/b@${COMMIT} # v1.2.3`), []],
  ["a version", deployWith("a/b@v1"), ["by its full commit"]],
  ["a short commit", deployWith("a/b@0123abc"), ["by its full commit"]],
  ["no time limit", deployWith(`a/b@${COMMIT}`, ""), ["Add timeout-minutes"]],
])("a workflow with %s", async (_name, text, wanted) => {
  expect.hasAssertions();
  const problems = await inRepo(
    { ".github/workflows/deploy.yml": text },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("deploy.yml")),
  ).toStrictEqual(
    wanted.map((words) => expect.stringContaining(words) as unknown),
  );
});

const START =
  "## Quick start\n\n```sh\nmise install\nbun install\nbun run app up\n```\n";
const README = `# Notes\n\nKeeps notes.\n\n${START}`;

test.each([
  ["the one shape", README, 0],
  ["more after the start", `${README}\nStop it with down.\n`, 1],
  ["a second paragraph", README.replace(START, `More.\n\n${START}`), 1],
  ["a missing command", README.replace("mise install\n", ""), 1],
  ["a long sentence", README.replace("Keeps notes.", "a".repeat(161)), 1],
  ["nothing", "", 1],
])("a readme with %s", async (_name, readme, count) => {
  expect.hasAssertions();
  const problems = await inRepo({ "README.md": readme }, layoutProblems);
  expect(
    problems.filter((problem) => problem.startsWith("README.md: ")),
  ).toHaveLength(count);
});

test("there are no notes for agents", async () => {
  expect.hasAssertions();
  const names = ["AGENTS.md", "CLAUDE.md", "apps/web/AGENTS.md"];
  const problems = await inRepo(
    Object.fromEntries(names.map((name) => [name, "a"])),
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("Turn each fact into")),
  ).toHaveLength(names.length);
});

test("the verify skill holds only its pages, its launcher and fakes named after real services", async () => {
  expect.hasAssertions();
  const skill = ".claude/skills/verify-notes";
  const good = {
    [`${skill}/SKILL.md`]: "a",
    [`${skill}/deploy.md`]: "a",
    [`${skill}/evals.md`]: "a",
    [`${skill}/scripts/app.ts`]: "",
    [`${skill}/scripts/proxy.ts`]: "",
    [`${skill}/scripts/services/notes.ts`]: "",
    ".claude/skills/restore/references/steps.md": "a",
    ".codex/skills/verify-notes": "a",
  };
  const bad = [
    `${skill}/features/notes.md`,
    `${skill}/notes.md`,
    `${skill}/references/e2e.md`,
    `${skill}/scripts/project/line.ts`,
    `${skill}/scripts/services/line.ts`,
  ];
  const problems = await inRepo(
    { ...good, ...Object.fromEntries(bad.map((file) => [file, "a"])) },
    layoutProblems,
  );
  const wrong = problems.filter((problem) => problem.includes("skills/"));
  expect(filesIn(wrong)).toStrictEqual(bad);
  expect(wrong.join("\n")).toContain("Add apps/{api}/src/repositories/line.ts");
});

test("an end-to-end test is in the folder of its page's address", async () => {
  expect.hasAssertions();
  const pages = [
    "apps/web/src/routes/index.tsx",
    "apps/web/src/routes/_app/detail.$id.tsx",
    "apps/web/src/routes/{-$locale}/discovery/messages/route.tsx",
    "apps/web/src/routes/posts_/$id/edit.tsx",
    "apps/web/src/routes/dev/-parts.tsx",
    "apps/mobile/src/app/(app)/index.tsx",
    "apps/mobile/src/app/billing/_layout.tsx",
    "apps/mobile/src/app/(app)/visits/[id].tsx",
    "apps/marketing/src/pages/[locale]/prices.astro",
    "apps/marketing/src/pages/[...slug].astro",
  ];
  const good = [
    "web/e2e/home",
    "web/e2e/detail",
    "web/e2e/discovery/messages",
    "web/e2e/posts/edit",
    "web/e2e/shared",
    "mobile/e2e/home",
    "mobile/e2e/visits",
    "marketing/e2e/home",
    "marketing/e2e/prices",
  ];
  const bad = [
    "marketing/e2e/locale/prices",
    "marketing/e2e/visits",
    "mobile/e2e/billing",
    "web/e2e/detail/id",
    "web/e2e/dev/-parts",
    "web/e2e/discovery",
  ];
  const problems = await inRepo(
    {
      ...Object.fromEntries(pages.map((file) => [file, ""])),
      ...Object.fromEntries(
        [...good, ...bad].map((folder) => [`apps/${folder}/a.test.ts`, ""]),
      ),
      "apps/web/e2e/compare/a.fixture.ts": "",
      "apps/web/e2e/a.test.ts": "",
    },
    layoutProblems,
  );
  const wrong = problems.filter((problem) => problem.includes("/e2e/"));
  expect(filesIn(wrong)).toStrictEqual(
    inOrder([
      ...bad.map((folder) => `apps/${folder}/a.test.ts`),
      "apps/web/e2e/a.test.ts",
      "apps/web/e2e/compare/a.fixture.ts",
    ]),
  );
  expect(wrong.join("\n")).toContain(
    "one of: detail, discovery/messages, home, notes, posts/edit, shared.",
  );
});

test("a project cannot lose the files and lines that run its checks", async () => {
  expect.hasAssertions();
  await expect(inRepo({}, layoutProblems)).resolves.toStrictEqual([]);
  const files = [
    ".github/dependabot.yml",
    ".github/workflows/audit.yml",
    ".github/workflows/ci.yml",
    "apps/api/bunfig.toml",
    "bunfig.toml",
    "test-settings.json",
  ];
  const lost = await inRepo({}, async () => {
    await Bun.$`rm ${files}`;
    return layoutProblems();
  });
  expect(lost).toHaveLength(files.length);
  expect(lost.join("\n")).toContain("package.json: Add bunfig.toml.");
  const empty = await inRepo(
    Object.fromEntries(
      [...files, "package.json"].map((file) => [file, "[test]\n"]),
    ),
    layoutProblems,
  );
  expect(
    empty.filter((problem) => problem.includes("Add a line that starts with")),
  ).toHaveLength(11);
});

test("a repository may store files with Bun", async () => {
  expect.hasAssertions();
  const file = `${API}/repositories/files.ts`;
  await expect(
    lint({ [file]: 'import { S3Client } from "bun";\nnew S3Client();\n' }),
  ).resolves.toBe("");
});

const saveWith = async (options: string) =>
  lint({
    [`${WEB}/data/notes/note-send-mutation.ts`]: `import { useMutation } from "@tanstack/react-query";
export function useNoteSendMutation() {
  return useMutation({ mutationKey: notesKeys.send(), ${options} });
}\n`,
  });

test("a save with nothing to refresh says so in its own meta", async () => {
  expect.hasAssertions();
  await expect(saveWith("mutationFn, meta: { refreshes: [] }")).resolves.toBe(
    "",
  );
});

test.each([
  ["no meta", "mutationFn"],
  ["other fields in meta", 'mutationFn, meta: { page: "notes" }'],
  ["a list that is not empty", 'mutationFn, meta: { refreshes: ["notes"] }'],
  ["a value that is not a list", "mutationFn, meta: { refreshes: false }"],
  ["the list outside meta", "mutationFn, refreshes: []"],
  ["the list deeper in meta", "mutationFn, meta: { a: { refreshes: [] } }"],
  [
    "the list in what it sends",
    "mutationFn: async () => send({ meta: { refreshes: [] } })",
  ],
])("a save that refreshes nothing is reported with %s", async (_, options) => {
  expect.hasAssertions();
  await expect(saveWith(options)).resolves.toContain("Refresh what changed");
});

test("an app is known by what it is built with, not by its name", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "apps/orders/package.json": uses("hono"),
      "apps/orders/src/app.ts": "",
      "apps/orders/src/repositories/bank.ts": "",
      "apps/shop/package.json": uses("hono", "@tanstack/react-start"),
      "apps/shop/src/start.ts": "",
      "apps/till/package.json": uses("hono", "@tanstack/react-router"),
      "apps/till/src/start.ts": "",
      "apps/phone/package.json": uses("hono", "expo"),
      "apps/phone/src/app/index.tsx": "",
      "apps/docs/package.json": uses("astro"),
      "apps/docs/src/pages/index.astro": "",
      "apps/none/package.json": '{ "devDependencies": { "astro": "1.0.0" } }',
      "apps/two/package.json": uses("@tanstack/react-start", "expo"),
      "apps/two/src/start.ts": "",
      "apps/nested/package.json":
        '{ "config": { "dependencies": { "hono": "1" } }, "dependencies": { "expo": "1" } }',
      "apps/nested/src/app/index.tsx": "",
      ".claude/skills/verify-a/scripts/services/bank.ts": "",
      ".claude/skills/verify-a/scripts/services/post.ts": "",
    },
    layoutProblems,
  );
  const wrong = problems.filter((problem) =>
    /orders|shop|till|phone|docs|none|two|nested|skills/u.test(problem),
  );
  expect(filesIn(wrong)).toStrictEqual([
    ".claude/skills/verify-a/scripts/services/post.ts",
    "apps/none/package.json",
    "apps/till/src/start.ts",
    "apps/two/package.json",
    "apps/two/src/start.ts",
  ]);
  expect(wrong.join("\n")).toContain(
    "one of these in dependencies in its package.json: hono, expo, astro, @tanstack/react-router, @tanstack/react-start.",
  );
});

test("a package depends on no app", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "packages/ui/package.json":
        '{ "dependencies": {\n"@repo/shared": "workspace:*",\n"@repo/api": "workspace:*"\n} }\n',
    },
    layoutProblems,
  );
  expect(problems.join("\n")).toContain("never an app");
  await expect(
    inRepo(
      {
        "packages/ui/package.json":
          '{ "dependencies": { "@repo/shared": "workspace:*" } }\n',
      },
      layoutProblems,
    ),
  ).resolves.toStrictEqual([]);
});

test("a page template uses the JSON helpers", async () => {
  expect.hasAssertions();
  const template = "apps/marketing/src/pages/data.astro";
  const problems = await inRepo(
    { [template]: "<script set:html={JSON.stringify({ a: 1 })} />\n" },
    layoutProblems,
  );
  expect(problems.join("\n")).toContain(
    `${template}: Use parseJson(schema, text)`,
  );
});

test("comments are refused in styles, markup, SQL and settings, and strings are not comments", async () => {
  expect.hasAssertions();
  const bad = {
    "apps/web/src/globals.css": "a { color: red; } /* why */\n",
    "apps/web/index.html": "<p>a</p><!-- why -->\n",
    "apps/marketing/src/pages/a.astro": "<p>a</p>\n{/* why */}\n",
    "apps/api/migrations/0001.sql": "SELECT 1; -- why\n",
    ".github/workflows/ci.yml": "jobs:\n  # why\n  a: 1\n",
    "mise.toml": "# why\n",
  };
  const good = {
    "apps/liff/src/globals.css":
      '@source "../**/*.tsx";\na { content: "it\\"s /*"; }\n',
    "apps/api/migrations/0002.sql":
      "INSERT INTO a VALUES ('it''s -- fine');\n--> statement-breakpoint\n",
    ".github/workflows/deploy.yml":
      "uses: a/b@0123abc # v1.2.3\nrun: |\n  #!/bin/sh\n",
  };
  const problems = await inRepo({}, async () => {
    await Promise.all(
      Object.entries({ ...bad, ...good }).map(async ([file, text]) =>
        Bun.write(file, text),
      ),
    );
    return layoutProblems();
  });
  const found = problems.filter((problem) =>
    problem.includes("Delete the comments"),
  );
  expect(filesIn(found)).toStrictEqual(inOrder(Object.keys(bad)));
});

test("no script or workflow pays for AI answers", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "package.json": '{ "scripts": { "evals": "bun evals.ts --spend" } }\n',
      "scripts/evals.sh": "bun evals.ts --spend\n",
      ".github/workflows/deploy.yml": "run: bun evals.ts --spend\n",
      ".claude/skills/evals/scripts/run.ts": "bun evals.ts --spend\n",
      ".claude/skills/verify-a/scripts/app.ts":
        "await $`bun evals.ts --spend`;\n",
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("pays for AI")),
  ).toHaveLength(5);
});

test("scripts are TypeScript without a first line for the shell", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "scripts/count.mjs": "",
      "scripts/data/fill.js": "",
      "scripts/count.d.ts": "",
      "scripts/total.ts": "#!/usr/bin/env bun\n",
      "scripts/fine.ts": "",
      "scripts/report.sh": "#!/bin/sh\n",
      ".claude/skills/verify-a/scripts/app.mjs": "",
      ".claude/skills/restore/scripts/run.mjs": "",
    },
    layoutProblems,
  );
  expect(
    inOrder(problems.filter((problem) => /scripts\//u.test(problem))).map(
      (problem) => problem.replace(/(?<=: (?:\w+ ){2}\w+)\b[^]*/u, ""),
    ),
  ).toStrictEqual([
    ".claude/skills/restore/scripts/run.mjs: Write this in",
    ".claude/skills/verify-a/scripts/app.mjs: Write this in",
    "scripts/count.d.ts: Write this in",
    "scripts/count.mjs: Write this in",
    "scripts/data/fill.js: Write this in",
    "scripts/total.ts: Delete the first",
  ]);
});

test("packages come from the registry, and only the mobile app has Node", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "bun.lock":
        '    "a": ["a@1.0.0", "", {}, "sha512-a"],\n    "b": ["b@https://example.com/b.tgz", {}, "sha512-b"],\n    "c": ["c@github:a/c#1", {}, "a-c-1"],\n    "api": ["api@workspace:apps/api"],\n',
      "mise.toml": 'node = "26"\n',
      "apps/mobile/mise.toml": 'node = "26"\n',
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => /mise|lock/u.test(problem)),
  ).toStrictEqual([
    expect.stringContaining("bun.lock: Install this package"),
    expect.stringContaining("mise.toml: Delete this. Everything runs on Bun"),
  ]);
});

test("a wrong base stops the check instead of comparing with itself", async () => {
  expect.hasAssertions();
  await expect(
    inRepo({}, async () => layoutProblems("missing")),
  ).rejects.toThrow("Git does not know missing");
});

test("a script never repeats failed tests", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "package.json":
        '{ "scripts": {\n"e2e": "E2E_TELEMETRY_DISABLED=1 e2e run --retries 2"\n} }\n',
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("Delete this option")),
  ).toHaveLength(1);
});

test("a file cannot hide in .gitignore, and may have a Thai name", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    { "apps/web/public/หน้าหลัก.txt": "a" },
    async () => {
      await Bun.write(".gitignore", "apps/web\n");
      return layoutProblems();
    },
  );
  expect(problems.join("\n")).toContain(
    "apps/web/public/หน้าหลัก.txt: Take it out of .gitignore",
  );
  expect(problems.join("\n")).not.toContain("no place for");
});

test("a project cannot bring rules of its own", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "bunfig.toml": '[lint.rules]\neqeqeq = "off"\n',
      "package.json": '{ "knip": {} }\n',
      "tsconfig.json": '{ "compilerOptions": { "strict": false } }\n',
      "apps/api/tsconfig.json": '{ "compilerOptions": { "noCheck": true } }\n',
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("The rules come from jigo")),
  ).toHaveLength(4);
});

test("every file names the Bun version in use", async () => {
  expect.hasAssertions();
  const wrong = await inRepo(
    {
      "mise.toml": 'bun = "1.4.0"\n',
      Dockerfile:
        "FROM oven/bun:latest\nFROM oven/bun AS a\nFROM oven/bun:1.5.0-beta.5\nFROM oven/bun:1.5.0-slim\n",
      "apps/api/mise.toml": "bun = 'latest'\n",
    },
    versionProblems,
  );
  expect(wrong).toHaveLength(5);
  await expect(
    inRepo(
      {
        "mise.toml": `bun = "${Bun.version}"\n`,
        ".github/workflows/ci.yml": `uses: oven-sh/setup-bun@0123abc\nbun-version: '${Bun.version}'\n`,
      },
      versionProblems,
    ),
  ).resolves.toStrictEqual([]);
  await expect(inRepo({}, versionProblems)).resolves.toHaveLength(1);
});

test("refuses every comment, and repairs those that no tool can read", async () => {
  expect.hasAssertions();
  const script = `#!/usr/bin/env bun
/*! Licence */
// One line
/** JSDoc */
function first() {
  return /* two
  lines */ 1;
}
const second = 1; // Behind code
// @ts-expect-error
const third: string = 1;
const text = "// not a comment";
const kept = /* #__PURE__ */ first();
/* v8 ignore next */
const last = () => {
  return /* old\u2028break */ 2;
};
`;
  const cwd = await repo({
    "scripts/a.ts": script,
    "scripts/b.gen.ts": "// generated\n",
    "scripts/c.d.ts": "// generated\n",
  });
  const run = async (...args: string[]) =>
    Bun.$`${process.execPath} lint -f unix ${args}`.cwd(cwd).nothrow().text();
  const found = await run();
  expect(found.match(/Delete the comment/gu)).toHaveLength(9);
  const left = await run("--fix");
  expect(left.match(/Delete the comment/gu)).toHaveLength(4);
  const fixed = await Bun.file(nodePath.join(cwd, "scripts/a.ts")).text();
  expect(fixed.replaceAll(/\s*\n\s*/gu, "\n")).toBe(`#!/usr/bin/env bun
/*! Licence */
function first() {
return
1;
}
const second = 1;
// @ts-expect-error
const third: string = 1;
const text = "// not a comment";
const kept = /* #__PURE__ */ first();
/* v8 ignore next */
const last = () => {
return
2;
};
`);
});

test("refuses a second settings file in an API", async () => {
  expect.hasAssertions();
  await expect(
    lint({
      [`${API}/lib/env.ts`]: "export const port = Number(process.env.PORT);\n",
    }),
  ).resolves.toContain("Read settings from #/env.ts");
});

test("accepts the settings code that jigo writes", async () => {
  expect.hasAssertions();
  const names = ["server-env", "settings-file"];
  const files = await Promise.all(
    names.map(async (name): Promise<[string, string]> => [
      `${API}/lib/${name}.ts`,
      await Bun.file(
        nodePath.join(import.meta.dirname, `../src/shared/${name}.ts`),
      ).text(),
    ]),
  );
  await expect(lint(Object.fromEntries(files))).resolves.not.toContain(
    "/lib/se",
  );
});

test("accepts a server's own port, host and time to stop, and a check over two settings", async () => {
  expect.hasAssertions();
  const env = await Bun.file(
    nodePath.join(import.meta.dirname, `example/${API}/env.ts`),
  ).text();
  const changed = env
    .replace(
      "...serverEnv,",
      '...serverEnv,\n    SHUTDOWN_TIMEOUT_MS: serverEnv.SHUTDOWN_TIMEOUT_MS.prefault(45_000),\n    PORT: serverEnv.PORT.prefault(8787),\n    HOST: serverEnv.HOST.prefault("0.0.0.0"),',
    )
    .replace(
      "}),\n);",
      '}).refine(({ NODE_ENV, HOST }) => NODE_ENV !== "production" || HOST !== ""),\n);',
    );
  expect(changed).toContain("refine(({ NODE_ENV");
  await expect(lint({ [`${API}/env.ts`]: changed })).resolves.not.toContain(
    "Delete this",
  );
});

const PART = `${WEB}/components/interfaces/notes/note-title.tsx`;
const part = (
  className: string,
  imports = 'import { cn } from "#/lib/cn.ts";',
) =>
  `${imports}\n\nexport function NoteTitle({ className, wide }: { className: string; wide: boolean }) {\n  return <h1 className={${className}} />;\n}\n`;

test.each([
  'cn("text-title", wide && "w-full", className)',
  `cn("text-title", SIZES[\`size-\${wide}\`])`,
  "className",
  "`text-title`",
  `titleOf(\`\${wide}\`)`,
])("class names joined with cn have no problems: %s", async (className) => {
  expect.hasAssertions();
  await expect(lint({ [PART]: part(className) })).resolves.toBe("");
});

test.each([
  `\`text-title \${className}\``,
  `\`text-title \${wide ? 'w-full' : ''}\``,
  `cn(\`text-title \${className}\`)`,
  `wide ? \`text-title \${className}\` : className`,
  "'text-title ' + className",
  '["text-title", className].join(" ")',
  `cva(\`text-title \${SIZE}\`)()`,
  `cva("flex", { variants: { size: { sm: \`h-1 \${SIZE}\` } } })()`,
  `cn("flex", { [\`flex w-\${className}\`]: wide })`,
  `\`\${className}\${wide ? ' w-full' : ''}\``,
])("class names joined in another way are refused: %s", async (className) => {
  expect.hasAssertions();
  await expect(lint({ [PART]: part(className) })).resolves.toContain(
    'Join class names with cn("...", isOpen && "...", className)',
  );
});

test.each([
  ["a sum in a condition", 'index + 1 === count ? "pb-0" : "pb-2"'],
  ["a sum in a text's index", "SIZES[index + 1]"],
  ["a list that is no class name", 'KEYS.join(" ") === "" ? "a" : "b"'],
  ["a join in a call", 'titleOf(KEYS.join(" "))'],
  ["a condition in an object", 'cn("flex", { "w-full": "a" + className })'],
  ["a list in a condition", 'cn([{ flex: ["a", className].join(" ") }])'],
  ["one class with a value", `cn("icon", \`icon-\${className}\`)`],
  ["one class with a value at its end", '"language-" + className'],
  ["one value in a text", `cn(\`\${className}\`)`],
])("%s is not a joined class name", async (_, className) => {
  expect.hasAssertions();
  await expect(lint({ [PART]: part(className) })).resolves.toBe("");
});

const kept = (code: string, className: string) =>
  `export function NoteTitle({ className, wide }: { className: string; wide: boolean }) {\n  ${code}\n  return <h1 title={title} className={${className}} />;\n}\n`;

test.each([
  [`const row = \`flex \${className}\`;`, "row"],
  ['const row = ["flex", className].join(" ");', "wide ? row : undefined"],
  ['const row = "flex " + className;', "cn(row)"],
  ['let row = "flex"; row += " wide";', "row"],
  [`const rows = { a: { b: \`flex \${className}\` } };`, "rows.a.b"],
  [`const row = { a: \`flex \${className}\`, b: "flex" };`, 'row["a"]'],
  [`const row = { a: \`flex \${className}\` };`, "row[className]"],
])("a joined text in a variable is refused: %s", async (code, className) => {
  expect.hasAssertions();
  const problems = await lint({ [PART]: kept(code, className) });
  expect(problems.match(/Join class names/gu)).toHaveLength(1);
});

test("a variable that is set from itself does not stop the check", async () => {
  expect.hasAssertions();
  const code =
    'let row = { kind: "flex", next: rows }; row = row.next; row.next = row;';
  await expect(lint({ [PART]: kept(code, "row.kind") })).resolves.toBe("");
  const pair = "let a = b; let b = a; a = b; b = a;";
  await expect(lint({ [PART]: kept(pair, "a.kind") })).resolves.toBe("");
  await expect(
    lint({ [PART]: kept(code, `cn(row.kind, \`a \${wide}\`)`) }),
  ).resolves.toContain("Join class names");
});

test("a joined text that no class name uses is fine", async () => {
  expect.hasAssertions();
  const code =
    'const title = ["a", className].join(" ");\n  const rows = { a: "flex", title };';
  await expect(lint({ [PART]: kept(code, "rows.a") })).resolves.toBe("");
  await expect(lint({ [PART]: kept(code, 'rows["a"]') })).resolves.toBe("");
  await expect(
    lint({ [PART]: kept(code, "rows[className]") }),
  ).resolves.not.toContain("Join class names");
});

test("a server's own className is no class name of a screen", async () => {
  expect.hasAssertions();
  const code = `export const metric = (kind: string) => ({\n  className: \`jigo_\${kind}\`,\n});\n`;
  await expect(
    lint({ [`${API}/lib/metrics.ts`]: code }),
  ).resolves.not.toContain("Join class names");
});

test.each([
  'import { cn } from "cn";',
  'import { cn } from "@repo/ui/cn";',
  'import { clsx } from "clsx";',
  'import { twMerge } from "tailwind-merge";',
  'export { cn } from "cn";',
])("cn comes from one file: %s", async (imports) => {
  expect.hasAssertions();
  await expect(
    lint({ [PART]: part("cn(className)", imports) }),
  ).resolves.toContain('Import { cn } from "#/lib/cn.ts"');
});

test("a part may take the type of class names from clsx, and a prop may end in Class", async () => {
  expect.hasAssertions();
  const text = await lint({
    [PART]: `import type { ClassValue } from "clsx";\n${part("cn(className)").replace("/>;", `/>;\n}\nexport type Names = ClassValue;\nexport function Trip({ seat }: { seat: string }) {\n  return <Seat travelClass={\`\${seat} class\`} />;`)}`,
  });
  expect(text).not.toMatch(/jigo\(class\)/u);
});

test("fix takes cn from its one file, but leaves another cn, and an import that brings more", async () => {
  expect.hasAssertions();
  const use = (from: string) =>
    part("cn(className)", `import { cn } from "${from}";`);
  const file = (name: string) =>
    `${WEB}/components/interfaces/notes/${name}.tsx`;
  const mixed = part(
    "cn(className)",
    'import { cn, wide } from "#/lib/utils.ts";',
  );
  const chinese = part(
    "className",
    'import { cn as chinese } from "#/lib/locales.ts";',
  );
  const cwd = await repo({
    [`${WEB}/lib/utils.ts`]: 'export { cn } from "cn";\n',
    [`${WEB}/lib/built.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport function cn(...all: string[]) {\n  return twMerge(clsx(all));\n}\n',
    [`${WEB}/lib/extended.ts`]:
      'import { clsx } from "clsx";\nimport { extendTailwindMerge } from "tailwind-merge";\nconst twMerge = extendTailwindMerge({ extend: { theme: { text: ["fluid"] } } });\nexport function cn(...all: string[]) {\n  return twMerge(clsx(all));\n}\n',
    [file("extended")]: use("#/lib/extended.ts"),
    [`${WEB}/lib/arrow.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport const cn = (...all: string[]): string => twMerge(clsx(all));\n',
    [`${WEB}/lib/renamed.ts`]:
      'import { cn } from "#/lib/cn.ts";\nconst framed = (...all: string[]) => cn("border", ...all);\nexport { framed as cn };\n',
    [`${WEB}/lib/more.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "tailwind-merge";\nexport function cn(...all: string[]) {\n  return twMerge(clsx("border", all));\n}\n',
    [`${WEB}/lib/other.ts`]:
      'import { clsx } from "clsx";\nimport { twMerge } from "./framed.ts";\nexport function cn(...all: string[]) {\n  return twMerge(clsx(all));\n}\n',
    [file("d")]: use("#/lib/arrow.ts"),
    [file("shared")]: use("@repo/ui/cn"),
    [file("renamed")]: use("#/lib/renamed.ts"),
    [file("more")]: use("#/lib/more.ts"),
    [file("other")]: use("#/lib/other.ts"),
    [`${WEB}/lib/locales.ts`]: 'export const cn = "zh-CN";\n',
    [`${WEB}/lib/framed.ts`]:
      'import { cn as merge } from "#/lib/cn.ts";\nexport function cn(...all: string[]) {\n  return merge("framed", all);\n}\n',
    [`${WEB}/lib/folder/index.ts`]: 'export { cn } from "cn";\n',
    [file("framed")]: use("#/lib/framed.ts"),
    [file("folder")]: use("#/lib/folder"),
    [file("a")]: use("cn"),
    [file("b")]: use("#/lib/utils.ts"),
    [file("c")]: use("../../../lib/built.ts"),
    [file("mixed")]: mixed,
    [file("chinese")]: chinese,
  });
  const { stdout } = await Bun.$`${process.execPath} lint --fix -f unix`
    .cwd(cwd)
    .quiet()
    .nothrow();
  const now = async (names: string[]) =>
    Promise.all(
      names.map(async (name) =>
        Bun.file(nodePath.join(cwd, file(name))).text(),
      ),
    );
  const right = use("#/lib/cn.ts");
  await expect(now(["a", "b", "c", "d"])).resolves.toStrictEqual([
    right,
    right,
    right,
    right,
  ]);
  await expect(now(["mixed", "chinese", "folder"])).resolves.toStrictEqual([
    mixed,
    chinese,
    use("#/lib/folder"),
  ]);
  const own = ["extended", "framed", "renamed", "more", "other"];
  await expect(now([...own, "shared"])).resolves.toStrictEqual([
    ...own.map((name) => use(`#/lib/${name}.ts`)),
    use("@repo/ui/cn"),
  ]);
  const text = stdout.toString();
  expect(text).not.toContain("Error running JS plugin");
  const reported = text.matchAll(/notes\/(?<name>\w+)\.tsx.*Import \{ cn \}/gu);
  expect(
    inOrder([...reported].map(({ groups }) => groups?.name ?? "")),
  ).toStrictEqual(inOrder([...own, "shared", "mixed"]));
});

const astro = (name: string) =>
  `apps/marketing/src/components/ui/${name}.astro`;

test("a class name in an .astro file is joined with class:list", async () => {
  expect.hasAssertions();
  const bad = [
    `class={\`flex \${wide}\`}`,
    `class={ \`flex \${wide}\`}`,
    `class={wide ? \`flex \${wide}\` : ""}`,
    'class={["flex", extra].join(" ")}',
    'class={"flex " + extra}',
    'class={extra + " flex"}',
    'class={[a, wide && "b"].filter((each) => each).join(" ")}',
    `class:list={[wide === "a" && \`flex \${wide}\`]}`,
  ];
  const good = [
    'class:list={["flex", wide && "w-full"]}',
    `class={wide} title={\`a \${wide}\`}`,
    'class={wide} title={"a " + wide}',
    'class={index + 1 === count ? "pb-0" : "pb-2"}',
    'class={SIZES[wide]} title={["a", wide].join(" ")}',
    `class:list={["a", path === \`/\${wide}\` && "b"]}`,
    `class={path === \`/\${wide}\` ? "a" : "b"}`,
    'class:list={[KEYS.join(" ") === "" && "b"]}',
    'class={KEYS.join(" ") === "" ? "a" : "b"}',
    'class:list={[tag === prefix + "-on" && "b"]}',
    'class={tag === prefix + "-on" ? "a" : "b"}',
    `class={\`language-\${wide}\`}`,
    `class:list={["icon", \`icon-\${wide ? "a b" : "c"}-x\`]}`,
    'class={"icon-" + wide}',
    `class={getSizes()[\`size-\${wide}\`]}`,
    `class={sizeOf("a", \`\${wide}-b\`, 1)}`,
  ];
  const files: Record<string, string> = {};
  for (const [index, code] of bad.entries()) {
    files[astro(`bad-${index}`)] = `<p ${code}></p>\n`;
  }
  for (const [index, code] of good.entries()) {
    files[astro(`good-${index}`)] = `<p ${code}></p>\n`;
  }
  const problems = await inRepo(files, layoutProblems);
  expect(inOrder(problems)).toStrictEqual(
    bad.map(
      (_, index) =>
        `${astro(`bad-${index}`)}: Join class names with class:list={[...]}.`,
    ),
  );
});

test("lets a command read its own settings, but no other library code", async () => {
  expect.hasAssertions();
  const command = `import { z } from "zod";

import { readEnv } from "#/lib/server-env.ts";

const env = readEnv(z.object({ DATABASE_URL: z.string() }));
process.stdout.write(String(env.DATABASE_URL.length));
`;
  await expect(lint({ [`${API}/commands/migrate.ts`]: command })).resolves.toBe(
    "",
  );
  await expect(lint({ [`${API}/lib/migrate.ts`]: command })).resolves.toContain(
    "Only a command in src/commands/",
  );
});

test("a launcher has services with build and dev, a sign-in and fakes", async () => {
  expect.hasAssertions();
  const scripts = ".claude/skills/verify-shop/scripts";
  await expect(
    lint({
      [`${scripts}/app.ts`]:
        'import { execFileSync } from "node:child_process";\n\nimport { runApp } from "@mapringg/jigo/e2e/app";\n\nawait runApp({\n  root: "..",\n  prepare: async () => {\n    execFileSync("createdb", ["shop"]);\n    await Bun.spawn(["createdb", "shop"]).exited;\n  },\n  describe: () => ({ options: { dev: true } }),\n  ports: { web: 3000 },\n  options: { language: { type: "string" } },\n  services: { web: () => ({ build: ["build"], command: ["start"], dev: ["dev"] }) },\n});\n',
      [`${scripts}/proxy.ts`]:
        'export const signedIn = {\n  signOut: "POST /sign-out",\n  signIn: async (origin: string) => ({ token: origin }),\n};\n',
      [`${scripts}/services/line.ts`]:
        'import type { Server } from "node:http";\n\nexport type Given = Server;\nexport const options = { build: "fast" };\nconst serve = (id: string) => Response.json({ id });\nexport const answers = {\n  "GET /users/:id": () => serve("a"),\n};\n',
    }),
  ).resolves.toBe("");
});

test("a launcher may import runApp under another name", async () => {
  expect.hasAssertions();
  const found = await lint({
    ".claude/skills/verify-shop/scripts/app.ts":
      'import { runApp as launch } from "@mapringg/jigo/e2e/app";\n\nawait launch({ root: "..", ports: {}, services: {} });\n',
    ".claude/skills/verify-shop/scripts/services/line.ts":
      'import { fixtures } from "../fixtures.ts";\n\nexport const answers = {\n  "POST /servers": () => Response.json(fixtures.createServer()),\n};\n',
  });
  expect(found).not.toContain("Start the apps");
  expect(found).not.toContain("Export const answers");
});

test("a command calls services and repositories, and a worker stays in lib/", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/commands/add-tag.ts`]:
      'import { parseArgs } from "node:util";\n\nimport { listTags } from "#/repositories/tags.ts";\nimport { addTag } from "#/services/tags.ts";\n\nconst { positionals } = parseArgs({ allowPositionals: true });\nif (positionals.length === 0) {\n  throw new Error("Usage: bun run tags:add <name>");\n}\nawait addTag(positionals);\nawait listTags();\n',
    [`${API}/lib/tag-worker.ts`]: "onmessage = () => postMessage(1);\n",
    [`${WEB}/commands/icons.ts`]: 'await Bun.write("icon.svg", "");\n',
  });
  expect(found).toBe("");
});

test("a mobile test takes test from e2e, because no browser sends its writes", async () => {
  expect.hasAssertions();
  await expect(
    lint({
      "apps/mobile/e2e/home/open.test.ts":
        'import { test } from "e2e";\n\ntest("The app opens", async ({ app }) => app.open("/"));\n',
    }),
  ).resolves.toBe("");
});

test("finds things on a page as a person does", async () => {
  expect.hasAssertions();
  const file = "apps/web/e2e/notes/tags.test.ts";
  const linted = async (selector: string) =>
    lint({
      [file]: `test("A", async ({ browser }) => browser.locator(${selector}));\n`,
    });
  const bad = [
    '"tbody tr"',
    '"main:visible"',
    '"h3"',
    '".card"',
    '"#total"',
    "'[aria-label=\"Close\"]'",
    '"section > dl dd"',
    `\`main li:has(a[href="\${id}"])\``,
    "'main [data-post]'",
    "'[data-label=\"Save a copy\"] .card'",
    `\`[data-post="\${id}"] .card\``,
    `\`[data-post="\${id}"] a\``,
    `\`[data-x="\${id}"] [data-y="\${id}"] td\``,
    '"BUTTON"',
    '".Card"',
    "'[ARIA-LABEL=\"Close\"]'",
  ];
  const good = [
    '"html"',
    "'img[src*=\"images.invalid\"]'",
    '\'input[type="file"][accept=".csv"]\'',
    "'[data-label=\"Save a copy\"]'",
    "\"[data-email='a@b.co']\"",
    '"video"',
    "'input[type=\"file\"]'",
    '"[data-post]:visible"',
    `\`[data-post="\${id}"]\``,
    "'[data-region=\"posts\"] [data-post]'",
    `\`[data-file="\${id}.pdf"]\``,
    `\`[data-post="\${id}"] [data-part="a.b"]\``,
    '\'input[accept=".csv"][type="file"]\'',
    '"svg[role=presentation]"',
    "'[role-id=\"1\"]'",
    "MARK",
  ];
  const [refused, allowed] = await Promise.all([
    Promise.all(bad.map(async (selector) => linted(selector))),
    Promise.all(good.map(async (selector) => linted(selector))),
  ]);
  expect(
    bad.filter(
      (_, index) => refused[index]?.includes("as a person does") !== true,
    ),
  ).toStrictEqual([]);
  expect(good.filter((_, index) => allowed[index] !== "")).toStrictEqual([]);
});

test("a wait inside the page, and an address with options, are not refused", async () => {
  expect.hasAssertions();
  const found = await lint({
    "apps/web/e2e/notes/tags.test.ts": `test("A", async ({ browser }) => {
  await browser.goto("/notes", { waitUntil: "commit" });
  await browser.addInitScript(() => {
    setTimeout(() => globalThis.close(), 50);
  });
});
`,
  });
  expect(found).toBe("");
});

test("every rule of jigo is one lowercase word, and is on", () => {
  expect.hasAssertions();
  const rules = Object.keys(plugin.rules);
  expect(rules.filter((rule) => !/^[a-z]+$/u.test(rule))).toStrictEqual([]);
  expect(
    Object.entries(config.rules).filter(([rule]) => rule.startsWith("jigo/")),
  ).toStrictEqual(rules.map((rule) => [`jigo/${rule}`, "error"]));
});
