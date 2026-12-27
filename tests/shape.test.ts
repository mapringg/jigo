import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

import { layoutProblems, versionProblems } from "../src/check.ts";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-"));

afterAll(async () => rm(root, { recursive: true }));

const API = "apps/api/src";
const WEB = "apps/start/src";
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

/** Plants one mistake in a file of the example. */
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
  // Protection: API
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
    "no server time limit",
    `${API}/server.ts`,
    "idleTimeout: 60,",
    "",
    "Set idleTimeout",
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
    "does not import mongodb",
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
    'describe("notes routes"',
    'vi.mock("#/app.ts");\ndescribe("notes routes"',
    "Run the real code",
  ],
  [
    "a fixed wait in a test",
    apiTest,
    'describe("notes routes"',
    'await Bun.sleep(5);\ndescribe("notes routes"',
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
    "Do the rest in the handler",
  ],
  [
    "the database in a service",
    service,
    "import { env }",
    'import { db } from "#/lib/database.ts";\nimport { env }',
    "Read and write records through",
  ],
  [
    "a server without a time limit",
    `${API}/server.ts`,
    "idleTimeout: 60,",
    "idleTimeout: 0,",
    "Set idleTimeout",
  ],
  [
    "evals inside the app",
    service,
    "import { env }",
    'import { ask } from "../lib/evals/answers.evals.ts";\nimport { env }',
    "Evals cost money",
  ],
  [
    "a check added after the routes",
    `${API}/app.ts`,
    ".onError(onError)",
    ".use(authenticate).onError(onError)",
    "before the first .route",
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
    "Send the checked value",
  ],
  [
    "another way to check input",
    notesRoute,
    "import { factory }",
    'import { validator } from "hono/validator";\nimport { factory }',
    "does not import hono/validator",
  ],
  [
    "a typed query",
    notesDb,
    FIRST,
    `const rows = database.query<{ id: string }, []>("select").all();\n${FIRST}`,
    "checks every record",
  ],
  // Protection: web
  [
    "a token in browser storage",
    list,
    "const { data }",
    'localStorage.setItem("a", "b");\n  const { data }',
    "Never store a token",
  ],
  [
    "settings read in a component",
    list,
    "const { data }",
    "process.env.API_URL;\n  const { data }",
    "Read settings",
  ],
  [
    "the UTC day taken for the local day",
    list,
    "const { data }",
    "new Date().toISOString().slice(0, 10);\n  const { data }",
    "wrong near midnight",
  ],
  [
    "cookies joined into one",
    list,
    "const { data }",
    'headers.get("set-cookie");\n  const { data }',
    "getSetCookie",
  ],
  [
    "the UTC day taken with a default",
    list,
    "const { data }",
    'const [day = ""] = now.toISOString().split("T");\n  const { data }',
    "wrong near midnight",
  ],
  // Shape: API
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
    "a service that only passes a call on",
    service,
    "export async function identify",
    "export function find(token: string) {\n  return findSession(token);\n}\nexport async function identify",
    "only passes the call on",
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
  // Shape: web
  [
    "a second way to read",
    list,
    "useSuspenseQuery }",
    "useQuery }",
    "Read with useSuspenseQuery",
  ],
  [
    "a second way to change",
    list,
    "useSuspenseQuery }",
    "useMutation }",
    "Change data only in",
  ],
  [
    "a query written in a component",
    list,
    "useSuspenseQuery(notesQueryOptions())",
    "useSuspenseQuery({ queryKey: [], queryFn: x })",
    "Put it in #/data",
  ],
  [
    "a request in a component",
    list,
    "const { data }",
    'fetch("/api/notes");\n  const { data }',
    "Call an outside service",
  ],
  [
    "an effect in a component",
    list,
    "import { useSuspenseQuery }",
    'import { useEffect } from "react";\nimport { useSuspenseQuery }',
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
    "a long component",
    list,
    "import { useSuspenseQuery }",
    `${"\n".repeat(200)}import { useSuspenseQuery }`,
    "at most 200 lines",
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
    "import { PageIntro",
    'import { useState } from "react";\nimport { PageIntro',
    "A page only puts parts together",
  ],
  [
    "a helper exported from a page",
    page,
    "export const Route",
    "export const limit = 5;\nexport const Route",
    "does not export limit",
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
    `${WEB}/lib/storage.browser.ts`,
    'localStorage.setItem("token", value);\n',
    "Keep the token in memory",
  ],
  [
    "a token kept under another name",
    `${WEB}/lib/storage.browser.ts`,
    'localStorage.setItem("me", liff.getIDToken() ?? "");\n',
    "Keep the token in memory",
  ],
  [
    "a session's name inside a longer one",
    `${WEB}/lib/storage.browser.ts`,
    'storage.setItem("sessionIdV2", sessionIdFromServer);\n',
    "Keep the token in memory",
  ],
  [
    "a session's name",
    `${WEB}/lib/storage.browser.ts`,
    'sessionStorage.setItem("sessionId", value);\n',
    "Keep the token in memory",
  ],
  [
    "a token written as a property",
    `${WEB}/lib/storage.browser.ts`,
    "localStorage.me = value;\n",
    "Keep the token in memory",
  ],
  [
    "a server function that lets everyone in",
    `${WEB}/data/notes/export-server.ts`,
    "export const exportServer = createServerFn().middleware([]).validator(schema).handler(run);\n",
    "Check who asks",
  ],
  [
    "an AI step in a saved test",
    `${WEB}/../e2e/tags.test.ts`,
    'test("a", async ({ agent }) => agent.act("b"));\n',
    "no AI steps",
  ],
  [
    "end-to-end tests that run again until they pass",
    `${WEB}/../e2e.config.ts`,
    'export default defineConfig({ retries: 2, cache: "off" });\n',
    "Set retries: 0",
  ],
] as const)("refuses %s", async (...[, path, text, message]) => {
  expect.hasAssertions();
  await expect(lint({ [path]: text })).resolves.toContain(message);
});

test("leaves correct code alone", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/services/prices.ts`]:
      "const round = Math.round;\nexport function total(price: number) {\n  return round(price);\n}\n",
    [`${API}/routes/tags.test.ts`]:
      'vi.setSystemTime(0);\ntest("a", () => {\n  Date.now();\n});\n',
    [`${WEB}/components/ui/clock.tsx`]:
      'export function Clock() {\n  return [iso.toISOString().slice(11, 19), iso.toISOString().slice(0, 19), iso.toISOString().split("T")[1]];\n}\n',
    [`${WEB}/components/ui/time.tsx`]:
      'export function Time() {\n  const [, time] = iso.toISOString().split("T");\n  return time;\n}\n',
    [`${WEB}/lib/storage.browser.ts`]:
      'localStorage.setItem("sessionIdleTimeout", String(sessionIdleSeconds));\n',
    [`${WEB}/components/ui/long.tsx`]: `export function Long() {\n${"  a();\n".repeat(198)}}\n`,
  });
  expect(found).toBe("");
});

test("refuses a file the layout has no place for, and names the places", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${WEB}/features/notes/notes-list.tsx`]: "export const a = 1;\n",
  });
  expect(found).toContain("The layout has no place for");
  expect(found).toContain("components/interfaces/{resource}/{name}.tsx");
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

async function inRepo<T>(
  changes: Record<string, string>,
  run: () => Promise<T>,
) {
  const folder = await repo(changes);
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

test("the check sees what the linter cannot", async () => {
  expect.hasAssertions();
  const drop = "ALTER TABLE notes DROP COLUMN title;";
  const problems = await inRepo(
    {
      "AGENTS.md": "a".repeat(1001),
      "notes.txt": "a",
      [`${API}/routes/tags.ts`]: "",
    },
    async () => {
      await Bun.write("apps/api/migrations/0001.sql", drop);
      await Bun.$`git add -A && git -c user.name=a -c user.email=a@example.com commit -qm b`;
      return layoutProblems("HEAD~1");
    },
  );
  expect(problems.join("\n")).toContain("AGENTS.md: Cut it to 1000 bytes");
  expect(problems.join("\n")).toContain("no place for notes.txt");
  expect(problems.join("\n")).toContain("Add apps/api/src/routes/tags.test.ts");
  expect(problems.join("\n")).toContain(
    "Add a column or table and stop using the old one",
  );
});

test("a database change is seen before it is committed", async () => {
  expect.hasAssertions();
  const file = "apps/api/migrations/0001.sql";
  const problems = await inRepo({}, async () => {
    await Bun.write(file, "DROP TABLE notes;");
    const loose = await layoutProblems();
    await Bun.$`git add -A`;
    return [...loose, ...(await layoutProblems())];
  });
  expect(problems.filter((problem) => problem.startsWith(file))).toHaveLength(
    2,
  );
});

test("a workflow that deploys has no schedule, and none runs end-to-end tests", async () => {
  expect.hasAssertions();
  const schedule = 'on:\n  schedule:\n    - cron: "0 1 * * *"\n';
  const problems = await inRepo(
    {
      ".github/workflows/audit.yml": `${schedule}jobs:\n  audit:\n`,
      ".github/workflows/ci.yaml": `${schedule}jobs:\n  deploy:\n`,
      ".github/workflows/deploy.yml": "on:\n  push:\njobs:\n  deploy:\n",
      ".github/workflows/folded.yml": "run: >\n  bunx e2e\n  run\n",
      ".github/workflows/spaces.yml": "run: e2e  run\n",
      ".github/workflows/title.yml": "name: E2E run\n",
    },
    async () => layoutProblems(),
  );
  expect(
    problems.filter((problem) => problem.includes("workflows/")),
  ).toStrictEqual([
    expect.stringContaining("ci.yaml: Move the schedule"),
    expect.stringContaining("folded.yml: Run this by hand"),
    expect.stringContaining("spaces.yml: Run this by hand"),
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
    async () => layoutProblems(),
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

test("a script never repeats failed tests, and the app never loads evals", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "package.json":
        '{ "scripts": {\n"e2e": "E2E_TELEMETRY_DISABLED=1 e2e run --retries 2"\n} }\n',
    },
    async () => layoutProblems(),
  );
  expect(
    problems.filter((problem) => problem.startsWith("package.json")),
  ).toHaveLength(1);
  await expect(
    lint({ [`${API}/server.ts`]: 'import "#/lib/evals/a.evals.ts";\n' }),
  ).resolves.toContain("Evals cost money");
  await expect(
    lint({
      [`${API}/client.ts`]: 'export { a } from "#/lib/evals/a.evals.ts";\n',
    }),
  ).resolves.toContain("Evals cost money");
});

test("a file cannot hide in .gitignore, and may have a Thai name", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    { "apps/start/public/หน้าหลัก.txt": "a" },
    async () => {
      await Bun.write(".gitignore", "apps/start\n");
      return layoutProblems();
    },
  );
  expect(problems.join("\n")).toContain(
    "apps/start/public/หน้าหลัก.txt: Take it out of .gitignore",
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
    async () => layoutProblems(),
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
