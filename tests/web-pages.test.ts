import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect, test } from "vitest";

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
