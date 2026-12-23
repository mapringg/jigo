import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expoRouterPages, tanstackPages } from "./router-pages.mjs";
import { BROKEN, bare, keyOf, parse, textOf } from "./source.mjs";

const NEXT_PAGE = /^src\/app\/(?:(.*)\/)?page\.(?:[jt]sx?|mdx?)$/;
const ASTRO_PAGE = /^src\/pages\/(.+)\.(?:astro|mdx?|html)$/;
const SCREENS = "src/lib/navigation.ts";
const SCREEN_NAME = /^[a-z\d]+(?:-[a-z\d]+)*$/;
const SCREEN_HELP = `Export type Page as a union of { at: "<name>" } object types in kebab-case, one for each screen the app shows.`;

const read = (root, file) => readFileSync(join(root, file), "utf8");
const problem = (file, message) => ({ pages: new Map(), problems: [`${file}: ${message}`] });

function routed(files, app, pattern, route) {
  const pages = new Map();
  for (const file of files) {
    const match = pattern.exec(file.slice(app.length + 1));
    const page = match && route(match[1] ?? "");
    if (page && !pages.has(page)) pages.set(page, file);
  }
  return pages;
}

const joined = (segments) => `/${segments.join("/")}`;

function nextPages(root, app, files) {
  const pages = routed(files, app, NEXT_PAGE, (path) => {
    const segments = path.split("/").filter(Boolean);
    if (segments.some((segment) => /^(?:_|\(\.{1,3}\))/.test(segment))) return null;
    return joined(segments.filter((segment) => !/^(?:@|\([^.])/.test(segment)));
  });
  const problems = files
    .filter((file) => file.startsWith(`${app}/src/pages/`) || /^(?:app|pages)\//.test(file.slice(app.length + 1)))
    .map((file) => `${file}: Move it into ${app}/src/app/, the only place jigo looks for pages.`);
  for (const file of files.filter((name) => /^next\.config\.[cm]?[jt]s$/.test(name.slice(app.length + 1))))
    if (/\bpageExtensions\b/.test(read(root, file)))
      problems.push(`${file}: Remove pageExtensions and name every page page.tsx, so jigo finds it.`);
  return { pages, problems };
}

function astroPages(root, app, files) {
  const pages = routed(files, app, ASTRO_PAGE, (path) => {
    const segments = path.split("/");
    if (segments.some((segment) => segment.startsWith("_"))) return null;
    return joined(segments.at(-1) === "index" ? segments.slice(0, -1) : segments);
  });
  const problems = files
    .filter((file) => /^astro\.config\.[cm]?[jt]s$/.test(file.slice(app.length + 1)))
    .filter((file) => /\b(?:srcDir|injectRoute)\b/.test(read(root, file)))
    .map(
      (file) => `${file}: Remove srcDir and injectRoute and keep every page in ${app}/src/pages/, so jigo finds it.`,
    );
  return { pages, problems };
}

function screenName(type) {
  if (type?.type !== "TSTypeLiteral") return null;
  const at = type.members.find((member) => member.type === "TSPropertySignature" && keyOf(member) === "at");
  const literal = at?.typeAnnotation?.typeAnnotation;
  const name = literal?.type === "TSLiteralType" ? textOf(literal.literal) : null;
  return name && SCREEN_NAME.test(name) ? name : null;
}

function screens(root, app, files) {
  const file = `${app}/${SCREENS}`;
  if (!files.includes(file)) return problem(file, `Add it, because this app has one address. ${SCREEN_HELP}`);
  const { program, broken } = parse(file, read(root, file));
  if (broken) return problem(file, BROKEN);
  const page = program.body.find(
    (node) =>
      node.type === "ExportNamedDeclaration" &&
      node.declaration?.type === "TSTypeAliasDeclaration" &&
      node.declaration.id.name === "Page",
  )?.declaration.typeAnnotation;
  const members = page?.type === "TSUnionType" ? page.types : [page];
  const names = members.map((member) => screenName(bare(member)));
  if (names.includes(null)) return problem(file, SCREEN_HELP);
  return { pages: new Map(names.map((name) => [name, file])), problems: [] };
}

function dependsOn(root, app, pattern) {
  const { dependencies, devDependencies } = JSON.parse(read(root, `${app}/package.json`));
  return Object.keys({ ...dependencies, ...devDependencies }).find((name) => pattern.test(name));
}

const unread = (app, router) =>
  problem(`${app}/package.json`, `jigo cannot list the pages of an app that uses ${router} yet; add a finder to jigo.`);

function vitePages(root, app, files) {
  const other = dependsOn(root, app, /^(?:react-router(?:-dom)?|wouter|@tanstack\/react-start)$/);
  if (other) return unread(app, other);
  return dependsOn(root, app, /^@tanstack\/react-router$/)
    ? tanstackPages(root, app, files)
    : screens(root, app, files);
}

function expoPages(root, app, files) {
  return dependsOn(root, app, /^expo-router$/)
    ? expoRouterPages(root, app, files)
    : unread(app, "expo without expo-router");
}

const FINDERS = { next: nextPages, astro: astroPages, vite: vitePages, expo: expoPages };

export function findPages(root, { app, kind }, files) {
  const finder = FINDERS[kind];
  if (!finder)
    return problem(`${app}/package.json`, `jigo cannot list the pages of this kind of app yet; add a finder to jigo.`);
  const found = finder(
    root,
    app,
    files.filter((file) => file.startsWith(`${app}/`) && existsSync(join(root, file))),
  );
  if (found.pages.size === 0 && found.problems.length === 0)
    return problem(app, "jigo found no page in this app; add one where its framework reads them, or delete the app.");
  return found;
}
