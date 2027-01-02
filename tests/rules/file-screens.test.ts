import { expect, test } from "vitest";

import { lint, plant, WEB } from "./repo.ts";

const list = `${WEB}/components/interfaces/notes/note-list.tsx`;

const query = `${WEB}/data/notes/notes-query.ts`;

const change = `${WEB}/data/notes/note-create-mutation.ts`;

const page = `${WEB}/routes/_app/notes.tsx`;

const saveWith = async (options: string) =>
  lint({
    [`${WEB}/data/notes/note-send-mutation.ts`]: `import { useMutation } from "@tanstack/react-query";
export function useNoteSendMutation() {
  return useMutation({ mutationKey: notesKeys.send(), ${options} });
}\n`,
  });

test.each([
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
    "a query in the website",
    "apps/marketing/src/components/interfaces/home/home-hero.astro",
    '---\nimport { QueryClient } from "@tanstack/react-query";\nconst client = new QueryClient();\n---\n',
    "does not import @tanstack/react-query",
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
    "a unit test of a page",
    `${WEB}/routes/_app/notes.spec.tsx`,
    'test("a", () => {});\n',
    "There are no unit tests",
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
] as const)("refuses %s", async (...[, path, text, message]) => {
  expect.hasAssertions();
  await expect(lint({ [path]: text })).resolves.toContain(message);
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
    "routes/__root.tsx": `import { RootDocument } from "#/components/layouts/root-document.tsx";\nimport { rootHead } from "#/lib/root-head.ts";\nimport styles from "#/globals.css?url";\nexport const Route = createRootRoute({ head: () => rootHead({ title: "Shop", styles, icons: ["/favicon.ico"] }), shellComponent: RootDocument });\n`,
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
