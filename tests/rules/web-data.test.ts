import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

import { limitFor } from "../../src/shared/api-limits.ts";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-web-data-"));

afterAll(async () => rm(root, { recursive: true }));

const CONFIG = nodePath.join(import.meta.dirname, "only-jigo/oxlint.config.ts");
const WEB = "apps/web/src";
const QUERY = `${WEB}/data/notes/note-query.ts`;
const MUTATION = `${WEB}/data/notes/add-note-mutation.ts`;
const KEYS = `${WEB}/data/line-friends/keys.ts`;
const LIB = `${WEB}/lib/part.ts`;
const DOOR = `${WEB}/lib/api/forward.ts`;
const CLIENT = `${WEB}/lib/api/client.ts`;
const CACHE = `${WEB}/lib/query.ts`;

const FULL = nodePath.join(
  import.meta.dirname,
  "../../config/oxlint.config.ts",
);

async function lint(
  file: string,
  code: string,
  more: Readonly<Record<string, string>> = {},
) {
  const folder = nodePath.join(root, crypto.randomUUID());
  const all = {
    "bunfig.toml": `[lint]\nconfig = "${CONFIG}"\n`,
    "apps/web/package.json":
      '{ "dependencies": { "@tanstack/react-start": "1.0.0" } }',
    "apps/site/package.json": '{ "dependencies": { "astro": "1.0.0" } }',
    "apps/api/package.json": '{ "dependencies": { "hono": "1.0.0" } }',
    [file]: code,
    ...more,
  };
  await Promise.all(
    Object.entries(all).map(async ([path, text]) =>
      Bun.write(nodePath.join(folder, path), text),
    ),
  );
  return Bun.$`${process.execPath} lint -f unix apps`
    .cwd(folder)
    .quiet()
    .nothrow()
    .text();
}

const query = (options: string) =>
  `import { queryOptions } from "@tanstack/react-query";\nexport const noteQueryOptions = (id: string) => queryOptions({ ${options} });\n`;
const mutation = (options: string) =>
  `import { useMutation } from "@tanstack/react-query";\nexport const useAddNoteMutation = () => useMutation({ mutationKey: notesKeys.add(), ${options} });\n`;
const door = (more: string) =>
  `import { openDoor } from "#/lib/api-door.ts";\nexport const forwardToApi = openDoor({ apiUrl, ${more} });\n`;
const cache = (options: string) =>
  `import { queryClientWith } from "#/lib/query-client.ts";\nexport const makeCache = () => queryClientWith({ defaultOptions: { ${options} } });\n`;

const reading = (name: string, other: string, from: string) =>
  `import { queryOptions } from "@tanstack/react-query";\nimport { ${other}QueryOptions } from "${from}";\nexport const ${name}QueryOptions = () => queryOptions({ queryKey: notesKeys.${name}(), queryFn: async ({ client }) => client.query(${other}QueryOptions()) });\n`;

const REFRESH =
  "onSuccess: async () => cache.invalidateQueries({ queryKey: notesKeys.list() })";

test.each([
  [
    "a read",
    QUERY,
    query(
      'queryKey: notesKeys.one(id), staleTime: 2000, queryFn: async () => read(client.api.notes[":id"].$get({ param: { id } }))',
    ),
  ],
  [
    "a change",
    MUTATION,
    mutation(
      `mutationFn: async (json: Draft) => read(apiClient().api.notes.$post({ json })), ${REFRESH}`,
    ),
  ],
  [
    "a read that says that the answer can't be used, and one that passes on a failure",
    QUERY,
    query(
      'queryKey: notesKeys.detail(id), queryFn: async () => { const totals = await settle(readTotals(id)); if (!totals.ok) { throw totals.error; } if (totals.value.length === 0) { throw new RequestError({ code: "upstream_error", answer: "unreadable" }); } return totals.value; }',
    ),
  ],
  [
    "a read that keeps an error as a cause and throws none",
    QUERY,
    query(
      'queryKey: notesKeys.detail(id), queryFn: async () => { report(new Error("No totals.")); return readTotals(id); }',
    ),
  ],
  [
    "a notFound that names a page, in a read",
    QUERY,
    query(
      'queryKey: notesKeys.detail(id), queryFn: async () => notFound({ routeId: "/notes", throw: true })',
    ),
  ],
  [
    "a redirect in library code that beforeLoad calls",
    `${WEB}/lib/session-gate.ts`,
    'import { redirect } from "@tanstack/react-router";\nexport function needSession() {\n  redirect({ to: "/signin", throw: true });\n}\n',
  ],
  [
    "the cache that jigo writes",
    `${WEB}/lib/query-client.ts`,
    await Bun.file(
      nodePath.join(import.meta.dirname, "../../src/shared/query-client.ts"),
    ).text(),
  ],
  [
    "a read that needs a read of another folder",
    QUERY,
    reading("note", "session", "#/data/sessions/session-query.ts"),
  ],
  [
    "a read that needs another read of its own folder",
    QUERY,
    reading("note", "folder", "#/data/notes/folder-query.ts"),
  ],
  [
    "a change whose body says retry",
    MUTATION,
    mutation(
      `mutationFn: async (id: string) => read(client.api.notes.$post({ json: { id, retry: true } })), ${REFRESH}`,
    ),
  ],
  [
    "keys",
    KEYS,
    'const all = ["line-friends"] as const;\nconst list = (page: number) => [...all, "list", page] as const;\nexport const lineFriendsKeys = { all, one: (id: string) => [...all, id] as const, more: (page: number) => [...list(page), "more"] as const };\n',
  ],
  [
    "a door",
    DOOR,
    door('allowed: ["/api/notes/*", "/api/me"], cookies: ["session"]'),
  ],
  [
    "a client",
    CLIENT,
    'import { hc } from "hono/client";\nexport const client = createApiClient(hc<AppType>, { address, slower: { "POST /api/chats/*": 150_000 } });\nexport const file = async () => client.api.files.$get();\n',
  ],
  [
    "a cache",
    CACHE,
    cache("queries: { gcTime: Infinity }, mutations: { gcTime: 0 }"),
  ],
  [
    "a cache with a note of its own that is called retry",
    CACHE,
    cache('queries: { meta: { retry: "show button" } }'),
  ],
  [
    "a cache with a function that uses a value called retry",
    CACHE,
    cache(
      "queries: { retryDelay: (tries) => wait({ retry: tries }) }, mutations: { onError: (error) => { report(error, { retry: false }); } }",
    ),
  ],
  [
    "the options of another library",
    LIB,
    "export const load = make({ defaultOptions: { retry: 2 } });\n",
  ],
  [
    "a refusal that is told at once",
    MUTATION,
    mutation(
      `mutationFn, ${REFRESH}, onError: () => { void cache.invalidateQueries({ queryKey: notesKeys.list() }); }`,
    ),
  ],
  [
    "a refusal of something else than the save",
    MUTATION,
    mutation(
      "mutationFn, onSuccess: async () => { listen({ onError: async () => cache.invalidateQueries({ queryKey: notesKeys.list() }) }); await cache.invalidateQueries({ queryKey: notesKeys.list() }); }",
    ),
  ],
  [
    "a refusal with a button that refreshes",
    MUTATION,
    mutation(
      `mutationFn, ${REFRESH}, onError: () => { show({ onClick: async () => cache.invalidateQueries({ queryKey: notesKeys.list() }) }); }`,
    ),
  ],
  [
    "a change that sends a value called retry",
    MUTATION,
    mutation(
      `mutationFn: async (retry: boolean) => read(client.api.notes.$post({ json: { retry } })), ${REFRESH}`,
    ),
  ],
  [
    "a read in pages",
    QUERY,
    'import { infiniteQueryOptions } from "@tanstack/react-query";\nexport const noteQueryOptions = () => infiniteQueryOptions({ queryKey: notesKeys.list(), queryFn: async () => read(client.api.notes.$get()) });\n',
  ],
  [
    "keys with a shared start that is a key too",
    KEYS,
    'const all = ["line-friends"] as const;\nconst list = (page: number) => [...all, "list", page] as const;\nexport const lineFriendsKeys = { all, list, first: list, more: (page: number) => [...list(page), "more"] as const };\n',
  ],
  [
    "a request in the right place of the website",
    "apps/site/src/lib/api/client.ts",
    'import { hc } from "hono/client";\nconst client = createApiClient(hc<AppType>, { address });\nexport const notes = async () => read(client.api.notes.$get());\nexport const other = async () => fetch("https://example.com");\n',
  ],
  [
    "a door with a fixed list",
    DOOR,
    door('allowed: ["/api/notes/*"] as const, cookies: []'),
  ],
  [
    "a door with a cookie whose name ends differently each time",
    DOOR,
    door('allowed: ["/api/notes/*"], cookies: ["session", "si_oauth_*"]'),
  ],
  [
    "a door with an address for other websites",
    DOOR,
    door(
      'allowed: ["/api/webhook/*"], openToOtherSites: ["/api/webhook/*"], cookies: []',
    ),
  ],
  [
    "a value kept until the page closes",
    LIB,
    'export const keep = () => writeStored("session", "thiwaclinic.reloaded", "1");\n',
  ],
  [
    "an error of our kind",
    LIB,
    'export const late = () => new RequestError({ code: "late" });\nexport const fetch = 1;\n',
  ],
])("accepts %s", async (_, file, code) => {
  expect.hasAssertions();
  await expect(lint(file, code)).resolves.toBe("");
});

test.each([
  [
    "an answer that nobody reads",
    QUERY,
    query(
      "queryKey: notesKeys.list(), queryFn: async () => client.api.notes.$get()",
    ),
    "Put read(...)",
  ],
  ...(
    [
      ["a part of a screen", "#/components/interfaces/notes/note-list.tsx"],
      ["a page", "#/routes/notes.tsx"],
      ["a hook", "#/hooks/use-note.ts"],
      ["a mutation file", "#/data/notes/add-note-mutation.ts"],
      ["the keys of another folder", "#/data/sessions/keys.ts"],
    ] as const
  ).map(
    ([what, from]) =>
      [
        `a read that imports ${what}`,
        QUERY,
        `import { part } from "${from}";\n${query("queryKey: notesKeys.list(), queryFn: async () => part()")}`,
        from,
      ] as const,
  ),
  [
    "a door for every cookie",
    DOOR,
    door('allowed: ["/api/notes/*"], cookies: ["*"]'),
    "Name each cookie",
  ],
  [
    "a door for every cookie with a safe start",
    DOOR,
    door('allowed: ["/api/notes/*"], cookies: ["__Host-*"]'),
    "Name each cookie",
  ],
  [
    "a door for every cookie with a safe start in small letters",
    DOOR,
    door('allowed: ["/api/notes/*"], cookies: ["__http-*"]'),
    "Name each cookie",
  ],
  [
    "a door for a cookie with a gap in its name",
    DOOR,
    door('allowed: ["/api/notes/*"], cookies: ["si_*_state"]'),
    "Name each cookie",
  ],
  [
    "an address as text",
    QUERY,
    query(
      "queryKey: notesKeys.list(), queryFn: async () => readApi(schema, `/api/notes`)",
    ),
    "through the typed client",
  ],
  [
    "a key written in place",
    QUERY,
    query('queryKey: ["notes"], queryFn: load'),
    "Write the key in",
  ],
  [
    "a constant key written in place",
    QUERY,
    query('queryKey: ["notes"] as const, queryFn: load'),
    "Write the key in",
  ],
  [
    "an id encoded twice",
    QUERY,
    query(
      'queryKey: notesKeys.one(id), queryFn: async () => read(client.api.notes[":id"].$get({ param: { id: encodeURIComponent(id) } }))',
    ),
    "Give the id as it is",
  ],
  [
    "a save that ends before the screen shows it",
    MUTATION,
    mutation(
      "mutationFn, onSuccess: () => { void cache.invalidateQueries({ queryKey: notesKeys.list() }); }",
    ),
    "Return it",
  ],
  [
    "a refusal that waits for a refresh",
    MUTATION,
    mutation(
      `mutationFn, ${REFRESH}, onError: async () => cache.invalidateQueries({ queryKey: notesKeys.list() })`,
    ),
    "Don't wait here",
  ],
  [
    "a refusal that sometimes waits for a refresh",
    MUTATION,
    mutation(
      `mutationFn, ${REFRESH}, onError: async (error) => { if (isOld(error)) await cache.invalidateQueries({ queryKey: notesKeys.list() }); }`,
    ),
    "Don't wait here",
  ],
  [
    "a refusal that waits, with options made apart",
    MUTATION,
    `export const useAddNoteMutation = () => useMutation(mutationOptions({ mutationKey: notesKeys.add(), mutationFn, ${REFRESH}, onError: async () => cache.invalidateQueries({ queryKey: notesKeys.list() }) }));\n`,
    "Don't wait here",
  ],
  [
    "a refusal that waits, with a named type",
    MUTATION,
    `export const useAddNoteMutation = () => useMutation({ mutationKey: notesKeys.add(), mutationFn, ${REFRESH}, onError: async () => cache.invalidateQueries({ queryKey: notesKeys.list() }) } satisfies Options);\n`,
    "Don't wait here",
  ],
  [
    "a refusal whose function is elsewhere",
    MUTATION,
    mutation(`mutationFn, ${REFRESH}, onError: refresh`),
    "Write the function here",
  ],
  [
    "an end whose function is elsewhere",
    MUTATION,
    mutation(`mutationFn, ${REFRESH}, onSettled: notes.refresh`),
    "Write the function here",
  ],
  [
    "a refresh that delays the save and the refusal",
    MUTATION,
    mutation(
      `mutationFn, onSettled: async () => cache.invalidateQueries({ queryKey: notesKeys.list() })`,
    ),
    "Return the refresh in onSuccess",
  ],
  [
    "a refresh that nobody waits for",
    MUTATION,
    mutation(
      `mutationFn, onSettled: () => { void cache.invalidateQueries({ queryKey: notesKeys.list() }); }`,
    ),
    "Return the refresh in onSuccess",
  ],
  [
    "a change that is sent again",
    MUTATION,
    mutation(`retry: 3, mutationFn, ${REFRESH}`),
    "can be saved twice",
  ],
  [
    "a request in a page",
    `${WEB}/routes/notes.tsx`,
    'export const Route = createFileRoute("/notes")({ loader: async () => read(client.api.notes.$get()) });\n',
    "Ask the API only in",
  ],
  [
    "a request in a component",
    `${WEB}/components/interfaces/notes/note-list.tsx`,
    "export const NoteList = () => <button onClick={() => client.api.notes.$get()} />;\n",
    "Ask the API only in",
  ],
  [
    "defaults that change later",
    CACHE,
    "export const later = () => cache.setDefaultOptions({ mutations: { retry: 3 } });\n",
    "Give the options to queryClientWith",
  ],
  [
    "a door whose addresses are elsewhere",
    DOOR,
    'import { openDoor } from "#/lib/api-door.ts";\nconst allowed = ["/api/*"] as const;\nexport const forwardToApi = openDoor({ apiUrl, allowed, cookies: [] });\n',
    "same safe door",
  ],
  [
    "a door that opens everything in a template",
    DOOR,
    door("allowed: [`/api/*`], cookies: []"),
    "Name each resource",
  ],
  [
    "keys without a start",
    KEYS,
    'export const lineFriendsKeys = { list: () => ["friends"] as const };\n',
    'const all = ["line-friends"] as const;',
  ],
  [
    "keys with another start",
    KEYS,
    'const all = ["friends"] as const;\nexport const lineFriendsKeys = { all };\n',
    'const all = ["line-friends"] as const;',
  ],
  [
    "a key that does not start with all",
    KEYS,
    'const all = ["line-friends"] as const;\nexport const lineFriendsKeys = { all, list: () => ["line-friends", "list"] as const } as const;\n',
    "starts with all",
  ],
  [
    "a key that is no function",
    KEYS,
    'const all = ["line-friends"] as const;\nexport const lineFriendsKeys = { all, list: [...all, "list"] as const };\n',
    "starts with all",
  ],
  [
    "a door of its own",
    DOOR,
    'import { proxy } from "hono/proxy";\nexport const forwardToApi = async (request: Request) => proxy(address, request);\n',
    "same safe door",
  ],
  [
    "a door that opens everything",
    DOOR,
    door('allowed: ["/api/*"], cookies: []'),
    "Name each resource",
  ],
  [
    "a door that opens more than the API",
    DOOR,
    door('allowed: ["/*"], cookies: []'),
    "Name each resource",
  ],
  [
    "a door that also asks by hand",
    DOOR,
    `${door('allowed: ["/api/notes/*"], cookies: []')}export const other = async () => fetch(address);\n`,
    "Any other request",
  ],
  [
    "a client that encodes nothing",
    CLIENT,
    'import { hc } from "hono/client";\nexport const client = hc<AppType>(address);\n',
    "Build the client with createApiClient",
  ],
  [
    "Hono's own reading",
    CLIENT,
    'export { parseResponse as read } from "hono/client";\n',
    "Read an answer with read",
  ],
  [
    "Hono's own error",
    CLIENT,
    'import { DetailedError } from "hono/client";\nexport const isIt = (error: unknown) => error instanceof DetailedError;\n',
    "Read an answer with read",
  ],
  [
    "a read outside data/",
    LIB,
    "export const load = async () => client.api.notes.$get();\n",
    "Ask the API only in",
  ],
  [
    "a query in a hook",
    `${WEB}/hooks/use-notes.ts`,
    "export const useNotes = () => useSuspenseQuery({ queryKey: notesKeys.list(), queryFn: load });\n",
    "where every read and change is",
  ],
  [
    "a request by hand",
    LIB,
    'export const load = async () => globalThis.fetch("https://a.test");\n',
    "Any other request",
  ],
  [
    "a changed fetch",
    LIB,
    "globalThis.fetch = follow;\nexport {};\n",
    "Give the client its own fetch",
  ],
  [
    "an error class of its own",
    LIB,
    'export class SaveError extends Error {\n  public override name = "SaveError";\n}\n',
    "Use RequestError",
  ],
  [
    "storage by hand",
    LIB,
    'export const kept = () => globalThis.localStorage.getItem("a");\n',
    "Use readStored",
  ],
  [
    "a token in storage",
    LIB,
    'export const keep = () => writeStored("local", "me", liff.getIDToken());\n',
    "Keep the token in memory",
  ],
  [
    "a session in storage",
    LIB,
    'export const keep = () => writeStored("local", "session", value);\n',
    "Keep the token in memory",
  ],
  [
    "a timer by hand",
    LIB,
    "export const later = () => setTimeout(run, 10);\n",
    "Schedule work with runAfter",
  ],
  [
    "a cache of its own",
    CACHE,
    'import { QueryClient } from "@tanstack/react-query";\nexport const makeCache = () => new QueryClient();\n',
    "Make it with queryClientWith",
  ],
  [
    "a cache that changes the shared values as a constant",
    CACHE,
    cache("queries: { retry: 1 } as const"),
    "Delete this. queryClientWith",
  ],
  [
    "a cache that changes the shared values with a checked type",
    CACHE,
    cache("queries: { staleTime: 1 } satisfies object"),
    "Delete this. queryClientWith",
  ],
  [
    "a cache that changes the shared values",
    CACHE,
    cache("mutations: { retry: 1 }"),
    "Delete this. queryClientWith",
  ],
  ...["Error", "TypeError", "RangeError"].map(
    (name) =>
      [
        `a read that throws a ${name} of its own`,
        QUERY,
        query(
          `queryKey: notesKeys.detail(id), queryFn: async () => { const totals = await settle(readTotals(id)); if (!totals.ok) { throw new ${name}("The request failed."); } return totals.value; }`,
        ),
        "Pass on the failure that you got",
      ] as const,
  ),
  [
    "a cache that shows the browser every error",
    CACHE,
    cache("dehydrate: { shouldRedactErrors: () => false }"),
    "Delete this. queryClientWith decides which errors",
  ],
  [
    "a redirect in a read",
    QUERY,
    query(
      'queryKey: notesKeys.detail(id), queryFn: async () => redirect({ to: "/", throw: true })',
    ),
    "Never throw a redirect in a read",
  ],
  [
    "a notFound with data in a read",
    QUERY,
    query(
      "queryKey: notesKeys.detail(id), queryFn: async () => notFound({ data: { id }, throw: true })",
    ),
    "The browser can get it as it is",
  ],
  [
    "a door that lets other websites change everything",
    DOOR,
    door(
      'allowed: ["/api/notes/*"], openToOtherSites: ["/api/*"], cookies: []',
    ),
    "Name each resource",
  ],
  [
    "a key with a block",
    KEYS,
    'const all = ["line-friends"] as const;\nexport const lineFriendsKeys = { all, list: (page?: number) => { const shown = page ?? 1; return [...all, shown] as const; } };\n',
    "without a block",
  ],
  [
    "a request in a page of the website",
    "apps/site/src/pages/feed.ts",
    "export const GET = async () => client.api.notes.$get();\n",
    "Ask the API only in #/lib/api/",
  ],
  [
    "a request in other code of the website",
    "apps/site/src/lib/notes.ts",
    "export const load = async () => client.api.notes.$get();\n",
    "Ask the API only in #/lib/api/",
  ],
  [
    "a short key without a start",
    KEYS,
    'const all = ["line-friends"] as const;\nconst list = () => ["friends"] as const;\nexport const lineFriendsKeys = { all, list };\n',
    "starts with all",
  ],
  [
    "a client that the API gives",
    "apps/api/src/client.ts",
    'import { hc } from "hono/client";\nexport const createClient = (address: string) => hc<AppType>(address);\n',
    "Export only types here",
  ],
])("refuses %s", async (...[, file, code, message]) => {
  expect.hasAssertions();
  await expect(lint(file, code)).resolves.toContain(message);
});

test("an address outside /api can be named as slower", () => {
  expect.hasAssertions();
  expect(limitFor("POST", "/mcp", { "POST /mcp": 60_000 })).toBe(60_000);
});

test("refuses two reads that need each other", async () => {
  expect.hasAssertions();
  const said = await lint(
    QUERY,
    reading("note", "session", "#/data/sessions/session-query.ts"),
    {
      "bunfig.toml": `[lint]\nconfig = "${FULL}"\n`,
      "apps/web/package.json":
        '{ "imports": { "#/*": "./src/*" }, "dependencies": { "@tanstack/react-start": "1.0.0" } }',
      [`${WEB}/data/sessions/session-query.ts`]: reading(
        "session",
        "note",
        "#/data/notes/note-query.ts",
      ),
    },
  );
  expect(said).toContain("import(no-cycle)");
});
