import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

import { FOLDER, WRITTEN } from "../src/written-files.ts";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-web-pages-"));

afterAll(async () => rm(root, { recursive: true }));

const CONFIG = nodePath.join(
  import.meta.dirname,
  "shape-only/oxlint.config.ts",
);
const CHECK = nodePath.join(import.meta.dirname, "../src/check.ts");
const WEB = "apps/web/src";
const LINE = "apps/line/src";

async function project(files: Record<string, string>) {
  const folder = nodePath.join(root, crypto.randomUUID());
  const all = {
    "bunfig.toml": `[lint]\nconfig = "${CONFIG}"\n`,
    "apps/web/package.json":
      '{ "dependencies": { "@tanstack/react-start": "1.0.0" } }',
    "apps/line/package.json":
      '{ "dependencies": { "@tanstack/react-router": "1.0.0" } }',
    "apps/site/package.json": '{ "dependencies": { "astro": "1.0.0" } }',
    "apps/phone/package.json": '{ "dependencies": { "expo": "1.0.0" } }',
    ...files,
  };
  await Promise.all(
    Object.entries(all).map(async ([path, text]) =>
      Bun.write(nodePath.join(folder, path), text),
    ),
  );
  return folder;
}

const lint = async (file: string, code: string) =>
  Bun.$`${process.execPath} lint -f unix apps`
    .cwd(await project({ [file]: code }))
    .quiet()
    .nothrow()
    .text();

async function layoutProblems(files: Record<string, string>) {
  const folder = await project(files);
  await Bun.$`git init -q && git add -A`.cwd(folder).quiet();
  const code = `const { layoutProblems } = await import(${JSON.stringify(CHECK)}); console.log((await layoutProblems()).join(${JSON.stringify("\n")}));`;
  return Bun.$`${process.execPath} -e ${code}`.cwd(folder).quiet().text();
}

const face = (src: string) =>
  `@font-face {\n  font-family: Own;\n  src: ${src};\n}\n`;
const rootPage = (options: string) =>
  `export const Route = createRootRoute({ headers: () => ({ "cache-control": "private, no-store" }), head: () => rootHead({ title: "Shop", styles, icons: ["/favicon.ico"] }), shellComponent: RootDocument, ${options} });\n`;
const shown = (jsx: string) =>
  `export function RootDocument() {\n  return ${jsx};\n}\n`;
const ROOT = `${WEB}/routes/__root.tsx`;
const SHELL = `${WEB}/components/layouts/admin-shell.tsx`;
const shell = (box: string, page = "{children}") =>
  `export function AdminShell({ children, className }) {\n  return (\n    <div className="flex">\n      <TopMenu />\n      <div ${box}>${page}</div>\n    </div>\n  );\n}\n`;
const DOCUMENT = `${WEB}/components/layouts/root-document.tsx`;

test.each([
  ["a root page", ROOT, rootPage("notFoundComponent: NotFound")],
  [
    "a script that is data or a file",
    DOCUMENT,
    shown(
      '<body><ScriptOnce>{early}</ScriptOnce><script src="/a.js" /><script type="application/ld+json">{data}</script></body>',
    ),
  ],
  [
    "a layout that names the box with every page",
    SHELL,
    shell('data-page-box className="flex-1 overflow-y-auto"'),
  ],
  [
    "a layout that scrolls around the box with every page",
    SHELL,
    shell(
      'className="overflow-auto"',
      '<div data-page-box className="overflow-auto">{children}</div>',
    ),
  ],
  [
    "a menu that scrolls and has groups",
    SHELL,
    shell(
      'className="overflow-y-auto"',
      "{groups.map((group) => <section key={group.id}>{group.children}</section>)}",
    ),
  ],
  [
    "a layout of a phone app that scrolls",
    "apps/phone/src/components/layouts/admin-shell.tsx",
    shell('className="overflow-scroll"'),
  ],
  [
    "a layout in which only the menu scrolls",
    SHELL,
    'export function AdminShell({ children }) {\n  return (\n    <div>\n      <nav className="overflow-y-auto"><Menu /></nav>\n      {children}\n    </div>\n  );\n}\n',
  ],
  [
    "a stream that nobody may change on the way",
    `${WEB}/lib/part.ts`,
    'export const headers = { "cache-control": "private, no-store, no-transform" };\n',
  ],
  [
    "a file that may be kept",
    `${WEB}/lib/part.ts`,
    'export const headers = { "cache-control": "public, max-age=3600, must-revalidate" };\n',
  ],
  [
    "the build settings of a web app",
    "apps/web/vite.config.ts",
    'import { webConfig } from "#/lib/web-config.ts";\nexport default webConfig({ routeRules });\n',
  ],
  [
    "the build settings of a LINE app",
    "apps/line/vite.config.ts",
    'import { liffConfig } from "#/lib/liff-config.ts";\nexport default defineConfig(({ mode }) => liffConfig({ plugins: [demo(mode)] }));\n',
  ],
] as const)("%s has no problems", async (...[, file, code]) => {
  expect.hasAssertions();
  await expect(lint(file, code)).resolves.toBe("");
});

test.each([
  [
    "a box with every page that has no name",
    SHELL,
    shell('className="flex-1 overflow-y-auto"'),
    "Add data-page-box to this element",
  ],
  ...[
    "<div>{children}</div>",
    "{props.children}",
    "{children ?? null}",
    "{isOpen ? children : null}",
    "{isLoading ? null : children}",
    "{isOpen && children}",
  ].map(
    (page) =>
      [
        `a box with every page, written as ${page}, that has no name`,
        SHELL,
        shell('className="overflow-auto"', page),
        "Add data-page-box to this element",
      ] as const,
  ),
  [
    "a box with every page that scrolls only on a small screen",
    SHELL,
    shell('className={cn("short:overflow-auto", className)}', "<Outlet />"),
    "Add data-page-box to this element",
  ],
  [
    "a longer way to say that nobody may keep a page",
    ROOT,
    'export const Route = createRootRoute({ headers: () => ({ "cache-control": "private, no-cache, no-store, max-age=0, must-revalidate" }) });\n',
    "no-store already says",
  ],
  [
    "a root page that is lost with its content",
    ROOT,
    "export const Route = createRootRoute({ component: Page });\n",
    "as shellComponent",
  ],
  [
    "styles that no list names",
    ROOT,
    `import "#/globals.css";\n${rootPage("")}`,
    "Import the address of the styles",
  ],
  [
    "a head in the page itself",
    DOCUMENT,
    shown('<head><meta charSet="utf-8" /></head>'),
    "Put it in head of",
  ],
  [
    "a script that is sent twice",
    DOCUMENT,
    shown("<script suppressHydrationWarning>{early}</script>"),
    "Use <ScriptOnce>",
  ],
  [
    "a check of its own against other websites",
    `${WEB}/start.ts`,
    "export const startInstance = createStart(() => ({ requestMiddleware: [createCsrfMiddleware()] }));\n",
    "Use refuseOtherSites()",
  ],
  [
    "a check against other websites that comes too late",
    `${WEB}/start.ts`,
    "export const startInstance = createStart(() => ({ requestMiddleware: [answers, refuseOtherSites()], serializationAdapters: [hideErrorDetails] }));\n",
    "Start the list with the check",
  ],
  [
    "a root page that asks Google for a font",
    ROOT,
    rootPage(
      'links: [{ rel: "stylesheet", href: "https://fonts.googleapis.com/css2?family=Inter" }]',
    ),
    "Install the font from @fontsource-variable",
  ],
  [
    "a root page that drops the script of rootHead",
    ROOT,
    'export const Route = createRootRoute({ head: () => ({ ...rootHead({ title: "Shop", styles, icons: [] }), scripts: [{ children: "1" }] }) });\n',
    "Keep the script of rootHead",
  ],
  [
    "a change that a page sends past the person check",
    `${WEB}/components/interfaces/notes/note-list.tsx`,
    'export const leave = () => navigator.sendBeacon("/api/notes");\n',
    "our own API through",
  ],
  [
    "a change that shared code sends past the person check",
    `${WEB}/lib/part.ts`,
    'export const leave = () => navigator.sendBeacon("/api/notes");\n',
    "Ask our API through",
  ],
  [
    "a start file that turns the check off for every page",
    `${WEB}/start.ts`,
    'export const startInstance = createStart(() => ({ requestMiddleware: [refuseOtherSites({ haveOwnDoor: ["/*"] })], serializationAdapters: [hideErrorDetails] }));\n',
    "Name each address that checks for other websites itself",
  ],
  [
    "an adapter after the one that hides every error",
    `${WEB}/start.ts`,
    "export const startInstance = createStart(() => ({ requestMiddleware: [refuseOtherSites()], serializationAdapters: [hideErrorDetails, other] }));\n",
    "End the list with the adapter",
  ],
  [
    "build settings of its own",
    "apps/web/vite.config.ts",
    "export default defineConfig({ plugins: [] });\n",
    "Write export default webConfig",
  ],
  [
    "a plugin that is there already",
    "apps/line/vite.config.ts",
    'import react from "@vitejs/plugin-react";\nimport { liffConfig } from "#/lib/liff-config.ts";\nexport default liffConfig({ plugins: [react()] });\n',
    "liffConfig has it",
  ],
] as const)("refuses %s", async (...[, file, code, message]) => {
  expect.hasAssertions();
  await expect(lint(file, code)).resolves.toContain(message);
});

test.each([
  "const { scripts, ...rest } = rootHead(tags); return { ...rest, scripts: [...scripts, own] };",
  "const shared = rootHead(tags); return { ...shared, scripts: [...shared.scripts, own] };",
])("a root page may add a script of its own: %s", async (head) => {
  expect.hasAssertions();
  await expect(
    lint(
      ROOT,
      `export const Route = createRootRoute({ head: () => { ${head} } });\n`,
    ),
  ).resolves.not.toContain("Keep the script");
});

const page = (options: string) =>
  `export const Route = createFileRoute("/notes")({ ${options} });\n`;
const mutation = (hook: string) =>
  `import { useMutation } from "@tanstack/react-query";\nexport ${hook}\n`;
const part = (code: string) => `export function NoteList() {\n  ${code}\n}\n`;
const router = (options: string, more = "") =>
  `export function getRouter() {\n  const router = createRouter({ routeTree, ${options} });\n  ${more}\n  return router;\n}\n`;
const failed = (name: string, hook: string, from: string) =>
  `import type { ErrorComponentProps } from "@tanstack/react-router";\nimport { ${hook} } from "${from}";\nexport function ${name}({ reset }: ErrorComponentProps) {\n  const retry = ${hook}(reset);\n  return <button onClick={retry}>{again}</button>;\n}\n`;
const refreshing = (code: string) =>
  `export const refresh = async (queryKey: QueryKey) => {\n  ${code}\n};\n`;
const PAGE = `${WEB}/routes/_app/notes/index.tsx`;
const PART = `${WEB}/components/interfaces/notes/note-list.tsx`;
const MUTATION = `${WEB}/data/notes/add-note-mutation.ts`;
const ROUTER = `${WEB}/router.tsx`;
const LIB = `${WEB}/lib/part.ts`;
const REFRESH =
  "mutationKey: notesKeys.add(), onSuccess: async () => cache.invalidateQueries({ queryKey: notesKeys.all })";
const CALLS =
  "keepPlace(router); leaveWhenSignedOut(queryClient, { signInAddress });";
const WHOLE =
  "parseSearch, stringifySearch, defaultErrorComponent: RouteError, defaultNotFoundComponent: NotFound, scrollRestoration: true, defaultRemountDeps: ({ params }) => params";

test.each([
  [
    "a page",
    PAGE,
    page(
      'validateSearch: pageSearch({ q: z.string() }), loaderDeps: ({ search }) => ({ q: search.q }), beforeLoad: needSession, loader: ({ context, deps }) => startReads(context.queryClient, notesQueryOptions(deps.q)), head: pageHead("Notes"), component: NotesPage',
    ),
  ],
  [
    "a page that names the values of its address",
    PAGE,
    `import { z } from "zod/mini";\nimport { pageSearch } from "#/lib/page-search.ts";\n${page("validateSearch: pageSearch({ q: z.string() })")}`,
  ],
  [
    "a sign-in page that names the values of its address",
    `${WEB}/routes/signin.tsx`,
    `import { z } from "zod/mini";\nimport { pageSearch } from "#/lib/page-search.ts";\n${page("validateSearch: pageSearch({ next: z.string() })")}`,
  ],
  [
    "a layout that waits for the session, and a page that takes the values of its layout",
    PAGE,
    page(
      "beforeLoad: async ({ context }) => { await context.queryClient.query(sessionQueryOptions()); }, loaderDeps: ({ search }) => ({ q: search.q })",
    ),
  ],
  [
    "a page whose parts have names of their own",
    PAGE,
    page(
      "validateSearch: signInSearch, head: notesHead, loader: () => notFound({ throw: true }), component: () => null",
    ),
  ],
  [
    "a page for every address that no other page has",
    `${WEB}/routes/$.tsx`,
    'export const Route = createFileRoute("/$")({ beforeLoad: () => notFound({ throw: true }), head: pageHead("Not found"), notFoundComponent: NotFound });\n',
  ],
  [
    "a page that leads to another one",
    PAGE,
    page('beforeLoad: () => redirect({ to: "/", search: true, throw: true })'),
  ],
  [
    "a page that throws the way to another one",
    PAGE,
    page(
      'beforeLoad: () => { throw redirect({ to: "/" }); }, loader: () => { throw notFound(); }',
    ),
  ],
  ...["useSuspenseQuery", "useSuspenseQueries", "useSuspenseInfiniteQuery"].map(
    (hook) =>
      [
        `a title that comes from ${hook}`,
        PART,
        `import { ${hook} } from "@tanstack/react-query";\n${part(`const { data, refetch } = ${hook}(noteQueryOptions(id)); return <><title>{data.name}</title><button onClick={refetch}>{data.name}</button></>;`)}`,
      ] as const,
  ),
  [
    "a title that comes from a read, on a line of its own",
    PART,
    part(
      "const note = useRead(noteQueryOptions(id)); return <><title>\n  {note.name}\n</title><h1>{note.name}</h1></>;",
    ),
  ],
  [
    "a picture with a title of fixed text",
    PART,
    part("return <svg><title>Notes</title></svg>;"),
  ],
  [
    "a picture with a title of fixed text beside a read",
    PART,
    part(
      "const note = useRead(noteQueryOptions(id)); return <><svg><title>Notes</title></svg><h1>{note.name}</h1></>;",
    ),
  ],
  ...[
    "{note.name}",
    "{pageTitle(note.name)}",
    "{`${note.name} | Notes`}",
    '{[note.name, "Notes"].join(" | ")}',
    '{note.names.join(", ")}',
    "{note.names.at(0)}",
    "{note.copy.name}",
    '{formatDate(note.date, "long")}',
    "{copy.kinds[note.kind]}",
    "{pageTitle(copy.kinds[note.kind])}",
    "{copy.title(note.name)}",
    "{titleOf(note.name, copy.title)}",
  ].map(
    (text) =>
      [
        `a title that comes from a read, written as ${text}`,
        PART,
        part(
          `const note = useRead(noteQueryOptions(id)); return <><title>${text}</title><h1>{note.name}</h1></>;`,
        ),
      ] as const,
  ),
  [
    "a part that also needs to read again",
    PART,
    'import { useSuspenseQuery } from "@tanstack/react-query";\nexport function NoteList() {\n  const { data, refetch } = useSuspenseQuery(noteQueryOptions());\n  const { mutateAsync: addNote } = useAddNoteMutation();\n  return <svg onClick={refetch}><title>{data}{addNote}</title></svg>;\n}\n',
  ],
  [
    "a change that is shown first, and put back",
    MUTATION,
    mutation(
      `const useAddNoteMutation = () => useMutation({ ${REFRESH}, mutationFn: async ({ id, ...json }: Draft) => save(id, json), onMutate: () => cache.setQueryData(key, next), onError: () => cache.setQueryData(key, old) });`,
    ),
  ],
  ["a router", ROUTER, router(WHOLE, CALLS)],
  [
    "an error page that tries again",
    `${WEB}/components/ui/route-error.tsx`,
    'import type { ErrorComponentProps } from "@tanstack/react-router";\nimport { ErrorPanel } from "#/components/ui/error-panel.tsx";\nconst retry = () => {\n  globalThis.location.reload();\n};\nexport function RouteError({ error }: ErrorComponentProps) {\n  return <ErrorPanel error={error} retry={retry} />;\n}\n',
  ],
  [
    "a part that resets its own reads",
    `${WEB}/components/ui/caught-error.tsx`,
    failed(
      "CaughtError",
      "useQueryErrorResetBoundary",
      "@tanstack/react-query",
    ),
  ],
  [
    "a read that is stopped before the screen changes",
    LIB,
    refreshing(
      "await client.cancelQueries({ queryKey }); client.setQueryData(queryKey, next); await client.invalidateQueries({ queryKey });",
    ),
  ],
  [
    "a hook that watches the browser",
    `${WEB}/hooks/use-wide.ts`,
    'import { useSyncExternalStore } from "react";\nexport const useWide = () => useSyncExternalStore(subscribe, read);\n',
  ],
  [
    "code that answers with 401",
    LIB,
    "export const answer = () => new Response(null, { status: 401 });\n",
  ],
  [
    "a sign-in that looks at its answer",
    `${WEB}/lib/api/session.ts`,
    "export const isRefused = ({ status }: Response) => status === 401;\n",
  ],
] as const)("%s in its place has no problems", async (...[, file, code]) => {
  expect.hasAssertions();
  await expect(lint(file, code)).resolves.toBe("");
});

test.each([
  [
    "a page that waits for its data",
    PAGE,
    page(
      "loader: async ({ context }) => { await context.queryClient.query(options); }",
    ),
    "Only start the reads",
  ],
  [
    "a page that starts a read in its own way",
    PAGE,
    page(
      "loader: ({ context }) => void context.queryClient.prefetchQuery(options)",
    ),
    "Only start the reads",
  ],
  [
    "a page that takes its context apart",
    PAGE,
    page(
      "loader: ({ context: { queryClient } }) => startReads(queryClient, options)",
    ),
    "Take { context }",
  ],
  [
    "a component inside a page file",
    PAGE,
    page("component: () => <NoteList />"),
    "Import the component",
  ],
  [
    "a title typed in the page file",
    PAGE,
    page('head: () => ({ meta: [{ title: "Notes - Shop" }] })'),
    "Write head: pageHead(title)",
  ],
  ...[
    "{note.first} {note.last}",
    "{note.first}{note.last}",
    "{note.name} | Notes",
    "Edit {note.name}",
    "{note.name} ",
  ].map(
    (text) =>
      [
        `a title in parts, written as ${text}`,
        PART,
        part(
          `const note = useRead(noteQueryOptions(id)); return <><title>${text}</title><h1>{note.name}</h1></>;`,
        ),
        "Give it one string",
      ] as const,
  ),
  [
    "a title of fixed text beside a read, on a line of its own",
    PART,
    part(
      "const note = useRead(noteQueryOptions(id)); return <><title>\n  Notes\n</title><h1>{note.name}</h1></>;",
    ),
    "Give the page its title in the route",
  ],
  [
    "a title in a component",
    PART,
    part("return <title>{name}</title>;"),
    "Give the page its title in the route",
  ],
  ...[
    "Notes",
    '{"Notes"}',
    "{`Notes`}",
    "{copy.title}",
    "{notesCopy.nav.title}",
    '{t("Notes")}',
    "{t(`Notes`)}",
    '{i18n.t("Notes")}',
    '{pageTitle("Notes")}',
    "{pageTitle(copy.title)}",
  ].map(
    (text) =>
      [
        `a title of fixed text, written as ${text}, beside a read`,
        PART,
        part(
          `const note = useRead(noteQueryOptions(id)); return <><title>${text}</title><h1>{note.name}</h1></>;`,
        ),
        "Give the page its title in the route",
      ] as const,
  ),
  [
    "values from the address that nobody checks",
    PAGE,
    page("validateSearch: searchRecord"),
    "Write validateSearch: pageSearch",
  ],
  [
    "the helper itself in place of its result",
    PAGE,
    page("validateSearch: pageSearch"),
    "Write validateSearch: pageSearch",
  ],
  [
    "a not-found that nobody throws",
    PAGE,
    page("loader: () => { notFound(); }"),
    "A call that nobody throws",
  ],
  [
    "a second way to read the data",
    PART,
    part("return useSuspenseQuery(noteQueryOptions()).data;"),
    "Read with useRead",
  ],
  [
    "a second way to take the data",
    PART,
    part("const { data } = useSuspenseQuery(noteQueryOptions());"),
    "Read with useRead",
  ],
  [
    "an own meaning of useRead",
    LIB,
    "export const useRead = () => ({ loading: true });\n",
    "Take it from #/lib/reads.ts",
  ],
  [
    "a store of its own",
    LIB,
    "export function createStore() {\n  return {};\n}\n",
    "Take it from #/lib/store.ts",
  ],
  [
    "a store written by hand",
    LIB,
    'import { useSyncExternalStore } from "react";\nexport const useIt = () => useSyncExternalStore(subscribe, read);\n',
    "Keep a shared value with createStore",
  ],
  [
    "a change without a name",
    PART,
    part("const { mutateAsync } = useAddNoteMutation();"),
    "Give it a name",
  ],
  [
    "a change that nobody waits for",
    PART,
    part("useAddNoteMutation().mutate(note);"),
    "Use mutateAsync",
  ],
  [
    "a mutation for one row",
    MUTATION,
    mutation(
      `const useAddNoteMutation = (id: string) => useMutation({ ${REFRESH}, mutationFn: async () => save(id) });`,
    ),
    "The hook takes nothing",
  ],
  [
    "a mutation function for one row",
    MUTATION,
    mutation(
      `function useAddNoteMutation(id: string) { return useMutation({ ${REFRESH}, mutationFn: async () => save(id) }); }`,
    ),
    "The hook takes nothing",
  ],
  [
    "a mutation that takes anything",
    MUTATION,
    mutation(
      `const useAddNoteMutation = () => useMutation({ ${REFRESH}, mutationFn: async (body: object) => save(body) });`,
    ),
    "Name the fields",
  ],
  [
    "a change that stays on the screen when it fails",
    MUTATION,
    mutation(
      `const useAddNoteMutation = () => useMutation({ ${REFRESH}, mutationFn: save, onMutate: () => cache.setQueryData(key, next) });`,
    ),
    "Add onError",
  ],
  [
    "a change in mutationOptions that stays on the screen when it fails",
    MUTATION,
    mutation(
      `const useAddNoteMutation = () => useMutation(mutationOptions({ ${REFRESH}, mutationFn: save, onMutate: () => cache.setQueryData(key, next) }));`,
    ),
    "Add onError",
  ],
  [
    "a message from the data",
    MUTATION,
    `import { say } from "#/lib/say.ts";\n${mutation(`const useAddNoteMutation = () => useMutation({ ${REFRESH}, mutationFn: save });`)}`,
    "Show the message where",
  ],
  [
    "a screen that decides who is signed out",
    PART,
    part("return error.status === 401 ? <SignIn /> : null;"),
    "Ask isSignedOut(error)",
  ],
  [
    "an error page that shows the text of the error",
    PART,
    part("return <p>{error.message}</p>;"),
    "Show fixed words, chosen by error.status",
  ],
  [
    "a client that sends people to another page",
    `${WEB}/lib/api/client.ts`,
    'export async function read(request: Promise<Response>) {\n  return request.catch(() => redirect({ to: "/signin", throw: true }));\n}\n',
    "Let the RequestError through",
  ],
  [
    "a screen that decides by the code of a refusal",
    PART,
    part('switch (error.code) { case "unauthenticated": return null; }'),
    "Ask isSignedOut(error)",
  ],
  [
    "a helper that decides who is signed out",
    LIB,
    'export const isOut = (error: Failure) => error.code === "unauthenticated";\n',
    "Ask isSignedOut(error)",
  ],
  [
    "a router that shows no error page",
    ROUTER,
    router(WHOLE.replace("defaultErrorComponent", "other")),
    "Add defaultErrorComponent",
  ],
  [
    "a router that writes addresses in its own way",
    ROUTER,
    router(WHOLE.replace("parseSearch, ", "")),
    "Add parseSearch and stringifySearch",
  ],
  [
    "an error page that does not reset the failed reads",
    `${WEB}/components/ui/route-error.tsx`,
    failed("RouteError", "useRetryPage", "#/hooks/use-retry-page.ts"),
    "Try again with globalThis.location.reload()",
  ],
  [
    "an error page that only starts the loader again",
    `${WEB}/components/ui/route-error.tsx`,
    'import { useRouter } from "@tanstack/react-router";\nexport function RouteError() {\n  const router = useRouter();\n  const retry = () => {\n    void router.invalidate();\n  };\n  return <button onClick={retry}>{again}</button>;\n}\n',
    "On an error page, try again with globalThis.location.reload()",
  ],
  ...[
    "void client.cancelQueries({ queryKey }); await client.invalidateQueries({ queryKey });",
    "await client.cancelQueries({ queryKey }, { silent: true }); await client.invalidateQueries({ queryKey });",
    "await client().cancelQueries({ queryKey }); return client().invalidateQueries({ queryKey });",
    "await Promise.all([client.cancelQueries({ queryKey })]); await Promise.all([client.invalidateQueries({ queryKey })]);",
  ].map(
    (code) =>
      [
        `a refresh that stops the last one: ${code}`,
        LIB,
        refreshing(code),
        "Leave out cancelQueries",
      ] as const,
  ),
  ...["basepath", "rewrite"].map(
    (name) =>
      [
        `a router that changes addresses with ${name}`,
        ROUTER,
        router(`${WHOLE}, ${name}`, CALLS),
        "Give each page the address that the browser asks for",
      ] as const,
  ),
  [
    "a router that loses the place on a long page",
    ROUTER,
    router(WHOLE, "leaveWhenSignedOut(queryClient, { signInAddress });"),
    "Call keepPlace(router)",
  ],
  [
    "a router that shows a page as the one before it was left",
    ROUTER,
    router(WHOLE.replace(/, defaultRemountDeps.*$/u, ""), CALLS),
    "Add defaultRemountDeps: ({ params }) => params",
  ],
  [
    "a router that keeps signed-out people",
    ROUTER,
    router(WHOLE),
    "Call leaveWhenSignedOut",
  ],
] as const)("refuses %s", async (...[, file, code, message]) => {
  expect.hasAssertions();
  await expect(lint(file, code)).resolves.toContain(message);
});

const errorPage = (code: string) =>
  `export function AppPageError() {\n  ${code}\n}\n`;

test.each([
  "<p>{error.message}</p>",
  '<p>{error.message || "failed"}</p>',
  "<p>{props.error.message}</p>",
  '<p>{"Failed: " + error.stack}</p>',
  "<p>{String(error)}</p>",
  "<p>{error.toString()}</p>",
  "<p>{error.reason}</p>",
  '<p>{error instanceof RequestError ? error.reason : "Failed"}</p>',
  '<p>{props.error.reason ?? "Failed"}</p>',
  "<p>{String(props.error)}</p>",
  '<p>{isKnown ? String(error) : "Failed"}</p>',
  '<p>{t("failed", { why: error.reason })}</p>',
])("an error page never shows the text of the error: %s", async (words) => {
  expect.hasAssertions();
  const file = `${WEB}/components/ui/app-page-error.tsx`;
  await expect(lint(file, errorPage(`return ${words};`))).resolves.toContain(
    "Show fixed words, chosen by error.status",
  );
  await expect(
    lint(
      file,
      errorPage(
        'return <p>{error.status === 404 ? "Gone" : t(error.code)}<List error={error instanceof Error ? error : new Error(String(error))} /></p>;',
      ),
    ),
  ).resolves.not.toContain("Show fixed words");
});

test("each part of an address is a folder, and a layout is in the folder that it holds", async () => {
  expect.hasAssertions();
  const routes = `${WEB}/routes`;
  const names = [
    "_app/route.tsx",
    "_app/notes/$id.tsx",
    "_app/notes/index.tsx",
    "robots[.]txt.ts",
    "_member.tsx",
    "_member/detail.$id.tsx",
    "_member/posts_/$id.edit.tsx",
    "_member/detail.about.lazy.tsx",
    "_app/notes/list.lazy.tsx",
  ];
  const email = "apps/email/src/routes/health.test.ts";
  const problems = await layoutProblems({
    ...Object.fromEntries(names.map((name) => [`${routes}/${name}`, ""])),
    [email]: "",
  });
  expect(problems).not.toContain(`${email}: Move it to`);
  const moves = problems
    .split("\n")
    .filter((line) => line.includes(": Move it to "))
    .map(
      (line) => line.replaceAll(`${routes}/`, "").split(/[.,] | beside/u)[0],
    );
  expect(moves).toStrictEqual([
    "_member.tsx: Move it to _member/route.tsx",
    "_member/detail.$id.tsx: Move it to _member/detail/$id.tsx",
    "_member/detail.about.lazy.tsx: Move it to _member/detail/about.lazy.tsx",
    "_member/posts_/$id.edit.tsx: Move it to _member/posts_/$id/edit.tsx",
  ]);
});

test("a lazy page has the same address, so its tests stay in the same folder", async () => {
  expect.hasAssertions();
  const problems = await layoutProblems({
    [`${WEB}/routes/_app/notes/index.lazy.tsx`]: "",
    "apps/web/e2e/notes/list.test.ts": "",
  });
  expect(problems).not.toContain("has no route");
});

test("fonts come from a package, and only a font of the device is written by hand", async () => {
  expect.hasAssertions();
  const problems = await layoutProblems({
    "apps/web/src/globals.css": `@import "@fontsource-variable/inter";\n${face('local("Arial")')}a {\n  background: url("/a.png");\n}\n`,
    "apps/line/src/globals.css": face(
      'url("#/assets/own.woff2") format("woff2")',
    ),
    "apps/site/src/globals.css":
      '@import url("https://fonts.googleapis.com/css2?family=Geist");\n',
    "apps/site/src/components/layouts/base-layout.astro":
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />\n',
    "apps/web/components.json": "{}\n",
  });
  const about = problems
    .split("\n")
    .filter((line) => /css|astro|components/u.test(line))
    .map((line) => line.slice(0, line.indexOf(" ", line.indexOf(": ") + 2)));
  expect(about.toSorted()).toStrictEqual([
    "apps/line/src/globals.css: Import",
    "apps/site/src/components/layouts/base-layout.astro: Install",
    "apps/site/src/globals.css: Install",
    "apps/web/components.json: Delete",
  ]);
});

test("a web app with a root page has a start file", async () => {
  expect.hasAssertions();
  const wanted = `${ROOT}: Add ${WEB}/start.ts.`;
  await expect(layoutProblems({ [ROOT]: "" })).resolves.toContain(wanted);
  await expect(
    layoutProblems({ [ROOT]: "", [`${WEB}/start.ts`]: "" }),
  ).resolves.not.toContain(wanted);
  await expect(
    layoutProblems({ [`${LINE}/routes/__root.tsx`]: "" }),
  ).resolves.not.toContain("start.ts");
});

const pageAt = (name: string) => `${WEB}/routes/${name}`;

async function misnamed(names: string[]) {
  const config = nodePath.join(import.meta.dirname, "../oxlint.config.ts");
  const folder = await project(
    Object.fromEntries(names.map((name) => [name, "export const a = 1;\n"])),
  );
  const found =
    await Bun.$`${process.execPath} lint --config ${config} -f unix apps`
      .cwd(folder)
      .quiet()
      .nothrow()
      .text();
  expect(found).toContain("problems");
  return names.filter((name) =>
    found
      .split("\n")
      .some((line) => line.startsWith(name) && line.includes("filename-case")),
  );
}

test("the name that jigo proposes for a page is a name that the linter accepts", async () => {
  expect.hasAssertions();
  const moves = {
    "audience.$templateId.tsx": "audience/$templateId.tsx",
    "audience.$templateId.lazy.tsx": "audience/$templateId.lazy.tsx",
    "teams.$teamId.notes.tsx": "teams/$teamId/notes.tsx",
    "teams.$teamId.$noteId.tsx": "teams/$teamId/$noteId.tsx",
    "list.{-$pageSize}.tsx": "list/{-$pageSize}.tsx",
    "posts.post-{$postId}.tsx": "posts/post-{$postId}.tsx",
    "chat/$chatId.tsx": "chat/$chatId/route.tsx",
  };
  const said = await layoutProblems(
    Object.fromEntries(
      [...Object.keys(moves), "chat/$chatId/files.tsx"].map((name) => [
        pageAt(name),
        "",
      ]),
    ),
  );
  for (const [from, to] of Object.entries(moves)) {
    expect(said).toContain(`${pageAt(from)}: Move it to ${pageAt(to)}`);
  }
  const proposed = Object.values(moves).map((name) => pageAt(name));
  await expect(
    layoutProblems(Object.fromEntries(proposed.map((name) => [name, ""]))),
  ).resolves.not.toContain("Move it to");
  await expect(misnamed(proposed)).resolves.toStrictEqual([]);
});

test("only the value in an address may have capitals in its file name", async () => {
  expect.hasAssertions();
  const wrong = [
    pageAt("notePage.tsx"),
    pageAt("$TemplateId.tsx"),
    pageAt("$template_id.tsx"),
    pageAt("notePage-{$noteId}.tsx"),
    `${WEB}/lib/$templateId.ts`,
  ];
  await expect(misnamed(wrong)).resolves.toStrictEqual(wrong);
});

test.each(WRITTEN)("the rules leave %s of jigo itself alone", async (name) => {
  expect.hasAssertions();
  const code = await Bun.file(nodePath.join(FOLDER, name)).text();
  await expect(lint(`${WEB}/lib/${name}`, code)).resolves.toBe("");
});
