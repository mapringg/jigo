import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { listFiles } from "../core/files.mjs";
import { findPages } from "../core/pages.mjs";
import "./git.mjs";
import { tree } from "./tree.mjs";

const VITE = `import { tanstackRouter } from "@tanstack/router-plugin/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tanstackRouter({ target: "react", routesDirectory: "src/app" })] });
`;
const HELP =
  'Set the pages folder with tanstackRouter({ routesDirectory: "src/app" }) from @tanstack/router-plugin/vite, its options written inline, so jigo finds every page.';
const route = (name = "createFileRoute") =>
  `import { ${name} } from "@tanstack/react-router";\n\nexport const Route = ${name}("/x")({});\n`;
const SCREEN = "export default function Screen() {\n  return null;\n}\n";

const LIFF = {
  "package.json": JSON.stringify({
    dependencies: { "@tanstack/react-router": "1", react: "19" },
    devDependencies: { vite: "8" },
  }),
  "vite.config.ts": VITE,
  "tsr.config.json": '{ "routesDirectory": "./src/app" }',
  "src/app/__root.tsx":
    'import { createRootRoute } from "@tanstack/react-router";\nexport const Route = createRootRoute({});\n',
  "src/app/index.tsx": route(),
};
const MOBILE = {
  "package.json": JSON.stringify({ dependencies: { expo: "59", "expo-router": "59" } }),
  "app.json": '{ "expo": { "plugins": ["expo-router"] } }',
  "babel.config.js": 'module.exports = { plugins: [["module-resolver", { root: ["./"] }]] };\n',
  "src/app/_layout.tsx": SCREEN,
  "src/app/index.tsx": SCREEN,
};

function finder(kind, base) {
  return (t, changes = {}, without = []) => {
    const files = Object.entries({ ...base, ...changes }).filter(([name]) => !without.includes(name));
    const root = tree(t, Object.fromEntries(files.map(([name, text]) => [`apps/x/${name}`, text])));
    const { pages, problems } = findPages(root, { app: "apps/x", kind }, listFiles(root));
    return { pages: [...pages.keys()].toSorted(), problems: problems.map((line) => line.replace("apps/x/", "")) };
  };
}
const liff = finder("vite", LIFF);
const mobile = finder("expo", MOBILE);
const routes = (names, text) => Object.fromEntries(names.map((name) => [`src/app/${name}.tsx`, text]));

test("TanStack Router pages are named by their address", (t) => {
  const names = [
    "(shop)/cart",
    "(shop)/route",
    "_auth",
    "_auth/me",
    "_auth/team/route",
    "billing/(sub)/route",
    "files/$",
    "notes/_layout",
    "notes/_layout/all",
    "orders/$orderId/index",
    "orders/route",
    "posts",
    "posts.index",
    "posts_.$id.edit",
    "sitemap[.]xml",
  ];
  const changes = {
    ...routes(names, route()),
    "src/app/late.lazy.tsx": route("createLazyFileRoute"),
    "src/app/-parts/row.tsx": "export const row = 1;\n",
    "src/app/globals.css": "",
  };
  deepEqual(liff(t, changes), {
    pages: [
      "/",
      "/billing",
      "/cart",
      "/files/$",
      "/late",
      "/me",
      "/notes",
      "/notes/all",
      "/orders",
      "/orders/$orderId",
      "/posts",
      "/posts/$id/edit",
      "/sitemap.xml",
      "/team",
    ],
    problems: [],
  });
  deepEqual(liff(t, { "vite.config.ts": VITE.replace(', routesDirectory: "src/app"', "") }).problems, []);
});

test("a TanStack Router app whose pages may sit elsewhere fails", (t) => {
  const found = (changes, without) => liff(t, changes, without).problems;
  deepEqual(found({}, ["vite.config.ts"]), [`vite.config.ts: ${HELP}`]);
  for (const config of [
    "export default {};\n",
    VITE.replace("src/app", "src/routes"),
    VITE.replace("{ target", "{ ...shared, target"),
    VITE.replace('{ target: "react", routesDirectory: "src/app" }', "options"),
  ])
    deepEqual(found({ "vite.config.ts": config }), [`vite.config.ts: ${HELP}`]);
  deepEqual(found({ "tsr.config.json": "{}" }), ['tsr.config.json: Set "routesDirectory": "./src/app".']);
  deepEqual(found({ "tsr.config.json": "{" }), [
    "tsr.config.json: Write a valid JSON object in it; jigo cannot read this file.",
  ]);
  for (const text of ["null", "[]"])
    deepEqual(found({ "tsr.config.json": text }), [
      "tsr.config.json: Write a valid JSON object in it; jigo cannot read this file.",
    ]);
  deepEqual(found({ "src/app/orders.pendingComponent.tsx": route() }), [
    "src/app/orders.pendingComponent.tsx: Move the pendingComponent into the route's own file or its .lazy.tsx file.",
  ]);
  deepEqual(found({ "vite.config.ts": VITE.replace("target:", 'indexToken: "home", target:') }), [
    "vite.config.ts: Remove indexToken and use TanStack's own file names, so jigo finds every page.",
  ]);
  deepEqual(found({ "src/lib/router.ts": 'import { createRoute } from "@tanstack/react-router";\n' }), [
    "src/lib/router.ts: Make each route of createRoute a file in src/app/, the only place jigo looks for pages.",
  ]);
  deepEqual(found({ "src/lib/router.ts": 'import * as router from "@tanstack/react-router";\n' }), [
    "src/lib/router.ts: Import names from @tanstack/react-router one by one, so jigo sees every route.",
  ]);
  const file = (name, text = route()) => found({ [`src/app/${name}`]: text });
  deepEqual(file("__virtual.ts"), [
    "src/app/__virtual.ts: Delete it and make each route a file, so jigo finds every page.",
  ]);
  deepEqual(file("row.tsx", "export const row = 1;\n"), [
    "src/app/row.tsx: Export const Route = createFileRoute(...)({ ... }) from it, or start its name with -, so it is clear whether it is a page.",
  ]);
  deepEqual(file("orders.loader.tsx"), ["src/app/orders.loader.tsx: Move the loader into the route's own file."]);
  deepEqual(file("[index].tsx"), [
    "src/app/[index].tsx: Rename it without [ ], which only [.] may use, so jigo can read its address.",
  ]);
  deepEqual(file("(shop).tsx"), [
    "src/app/(shop).tsx: Use (group) only as a whole folder name, so jigo can read its address.",
  ]);
  deepEqual(file("orders.tsx", "export const Route = createFileRoute("), [
    "src/app/orders.tsx: Fix the syntax error; jigo cannot read this file.",
  ]);
});

test("Expo Router pages are named by their address", (t) => {
  const names = [
    "(app)/_layout",
    "(app)/(tabs)/home",
    "(a,b)/shared",
    "+not-found",
    "files/[...rest]",
    "orders/[id]/index",
    "camera",
    "camera.web",
  ];
  const changes = {
    ...routes(names, SCREEN),
    "src/app/sign-in.tsx": 'export { SignIn as default } from "#/features/sessions/sign-in.tsx";\n',
    "src/app/+html.tsx": SCREEN,
    "src/app/hello+api.ts": "export const GET = () => new Response();\n",
  };
  deepEqual(mobile(t, changes), {
    pages: ["/", "/+not-found", "/camera", "/files/[...rest]", "/home", "/orders/[id]", "/shared", "/sign-in"],
    problems: [],
  });
});

test("an Expo app whose pages may sit elsewhere fails", (t) => {
  const found = (changes, without) => mobile(t, changes, without).problems;
  const root = "Remove the router's root option and keep every page in src/app/, so jigo finds it.";
  deepEqual(found({ "app/index.tsx": SCREEN }), [
    "app/index.tsx: Move it into apps/x/src/app/, the only place jigo looks for pages.",
  ]);
  deepEqual(found({ "app.json": '{ "expo": { "plugins": [["expo-router", { "root": "screens" }]] } }' }), [
    `app.json: ${root}`,
  ]);
  deepEqual(found({ "app.json": '{ "expo": { "extra": { "router": { "root": "screens" } } } }' }), [
    `app.json: ${root}`,
  ]);
  deepEqual(found({ "app.json": '{ "expo": { "extra": { "root": "https://example.com" } } }' }), []);
  deepEqual(found({ "app.config.ts": 'export default { extra: { root: "a" }, plugins: ["expo-router"] };\n' }), []);
  for (const config of [
    '{ expo: { extra: { router: false }, plugins: ["expo-router"] } }',
    "{ extra: { router: null } }",
    '{ plugins: [["expo-router", undefined]] }',
    '({ config }) => { const { router } = config.extra ?? {}; return { ...config, plugins: ["expo-router"] }; }',
  ])
    deepEqual(found({ "app.config.ts": `export default ${config};\n` }), []);
  deepEqual(found({ "app.config.ts": 'export default { extra: { router: { root: "screens" } } };\n' }), [
    `app.config.ts: ${root}`,
  ]);
  for (const options of ['{ root: "screens" }', "options", "{ ...options }", '{ [key]: "screens" }'])
    deepEqual(found({ "app.config.ts": `export default { plugins: [["expo-router", ${options}]] };\n` }), [
      `app.config.ts: ${root}`,
    ]);
  deepEqual(found({ "metro.config.js": 'process.env.EXPO_ROUTER_APP_ROOT = "screens";\n' }), [
    `metro.config.js: ${root}`,
  ]);
  deepEqual(found({ "index.js": 'import { ExpoRoot } from "expo-router";\n' }), [
    "index.js: Start the app from expo-router/entry instead of ExpoRoot, so src/app/ holds every page.",
  ]);
  deepEqual(found({ "src/app/row.tsx": "export const row = 1;\n" }), [
    "src/app/row.tsx: Export its screen as default, or move it out of src/app/, where Expo makes every file a page.",
  ]);
  deepEqual(found({ "src/app/+help.tsx": SCREEN }), [
    "src/app/+help.tsx: Rename it without the +; Expo Router has no such file.",
  ]);
  deepEqual(found({ "src/app/(shop).tsx": SCREEN }), [
    "src/app/(shop).tsx: Use (group) only as a folder name; Expo Router refuses a file with that name.",
  ]);
  deepEqual(found({ "package.json": '{ "dependencies": { "expo": "59" } }' }), [
    "package.json: jigo cannot list the pages of an app that uses expo without expo-router yet; add a finder to jigo.",
  ]);
  deepEqual(found({}, ["src/app/index.tsx"]), [
    "apps/x: jigo found no page in this app; add one where its framework reads them, or delete the app.",
  ]);
});
