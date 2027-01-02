import nodePath from "node:path";

import { expect, test } from "vitest";

import { API, inRepo, layoutProblems, lint, plant, uses, WEB } from "./repo.ts";

const service = `${API}/services/sessions.ts`;

const schema = `${API}/schemas/notes.ts`;

const appFile = `${API}/app.ts`;

const OK = '() => ({ status: "ok" })';

const READY =
  'async (c) => (await databaseAnswers()) ? { status: "ok" } : c.body(null, 503)';

async function withReady(ready: string) {
  const text = await Bun.file(
    nodePath.join(import.meta.dirname, "../example", appFile),
  ).text();
  return text.replace(
    ".use(authenticate)",
    `.get("/ready", ${ready})\n  .use(authenticate)`,
  );
}

const notesRoute = `${API}/routes/notes.ts`;

const notesDb = `${API}/repositories/notes.ts`;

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
] as const)("refuses %s", async (...[, path, from, to, message]) => {
  expect.hasAssertions();
  await expect(plant(path, from, to)).resolves.toContain(message);
});

test.each([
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

test("a route with a checked part of the address, and one with an empty answer, have no problems", async () => {
  expect.hasAssertions();
  const route = await Bun.file(
    nodePath.join(import.meta.dirname, "../example", `${API}/routes/notes.ts`),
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

test("an API needs an app file", async () => {
  expect.hasAssertions();
  const problems = await inRepo({}, async () => {
    await Bun.$`git rm -q ${appFile}`;
    return layoutProblems();
  });
  expect(problems.join("\n")).toContain("Add apps/api/src/app.ts");
});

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

test("a repository may store files with Bun", async () => {
  expect.hasAssertions();
  const file = `${API}/repositories/files.ts`;
  await expect(
    lint({ [file]: 'import { S3Client } from "bun";\nnew S3Client();\n' }),
  ).resolves.toBe("");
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
        nodePath.join(import.meta.dirname, `../../src/shared/${name}.ts`),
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
    nodePath.join(import.meta.dirname, `../example/${API}/env.ts`),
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
