import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { UI_APPS, describe } from "../typescript/plugin/paths.mjs";
import { layoutProblems, rootScriptProblems } from "./e2e-layout.mjs";
import { evalProblems, isEvalCode, runnerAdvice } from "./evals.mjs";
import { listFiles, statOf } from "./files.mjs";
import { git } from "./git.mjs";
import { classify } from "./markdown-lines.mjs";
import { definesTools } from "./mcp-tools.mjs";
import { findPages } from "./pages.mjs";
import { Scope, chainRoot } from "./scope.mjs";
import { BROKEN, answers, bare, lineAt, memberName, parse, requireParser, textOf, walk } from "./source.mjs";
import { readTests } from "./test-code.mjs";

const CODE = /\.[cm]?[jt]sx?$/;
const DECLARATION = /\.d\.[cm]?ts$/;
const TEST_NAME =
  /[._](?:tests?|specs?)(?:-d)?\.(?:[cm]?[jt]sx?|vue|svelte|astro|py|rb|go|rs|sh|bats)$|(?:^|\/)__tests__\/|(?:^|\/)test_[^/]+\.py$/i;
const SUPPORT = /\.(?:fixture|test-utils)\.[cm]?[jt]sx?$/;
const E2E_TEST = /^apps\/([^/]+)\/e2e\/([^/]+)\.test\.ts$/;
const API_TEST = /^(apps\/[^/]+)\/src\/features\/([^/]+)\/(routes|tools)\.test\.ts$/;
const ROUTES = /^(apps\/[^/]+)\/src\/features\/([^/]+)\/routes\.ts$/;
const TOOLS = /^(apps\/[^/]+)\/src\/features\/([^/]+)\/tools\.ts$/;
const FLOW = /^\.claude\/skills\/verify-[^/]+\/features\/([^/]+)\/([^/]+)\.md$/;
const E2E_FIXTURE = /^(?:\.\/|#e2e\/)[^/]+$/;
const IN_E2E = /(?:^|[#/])e2e\//;
const NAME = /^[a-z\d]+(?:-[a-z\d]+)*$/;
const PAGE = /^- `([^`]+)`$/;
const NO_PAGE = "- None.";
const LEFT = `write ${NO_PAGE} if no page is left`;
const E2E_HELP = "Import test from e2e, or from a *.fixture.ts in this e2e/ folder.";
const API_HELP = "Import test and vi from vitest, or from a *.fixture.ts outside e2e/.";
const E2E_LINES = 200;
const API_LINES = 300;
export const METHODS = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "query",
  "all",
  "on",
  "openapi",
]);
export const APP_PATHS = new Set(["/", "/health"]);
const BANNED = new Map([
  ...[
    "jest",
    "mocha",
    "ava",
    "tap",
    "tape",
    "uvu",
    "qunit",
    "jasmine",
    "cypress",
    "testcafe",
    "nightwatch",
    "@playwright/test",
    "@effect/vitest",
    "@fast-check/vitest",
    "@japa/runner",
  ].map((name) => [name, "test only with e2e and vitest"]),
  ...[
    "sinon",
    "proxyquire",
    "testdouble",
    "esmock",
    "rewire",
    "jest-mock",
    "vitest-mock-extended",
    "ioredis-mock",
    "redis-mock",
    "mongo-mock",
    "pg-mem",
    "mock-fs",
    "mock-knex",
    "prismock",
    "jest-mock-extended",
  ].map((name) => [name, "test the real code with a real database"]),
]);

const SUBMODULE = "160000";
const inApps = (file) => file.startsWith("apps/");

function trackedFiles(root) {
  const entries = git(root, ["ls-files", "-z", "-t", "-s"])
    .split("\0")
    .filter(Boolean)
    .map((line) => {
      const [, tag, mode, file] = /^(\S) (\d+) \S+ \d\t([^]*)$/.exec(line);
      const stat = statOf(root, file);
      return { tag, mode, file, stat };
    });
  const left = entries.filter(({ tag, stat }) => tag === "S" && !stat);
  if (left.length > 0)
    throw new Error(
      `git left ${left.length} tracked files out of this checkout, such as ${left[0].file}; run git sparse-checkout disable, then run jigo again.`,
    );
  const empty = entries.find(
    ({ mode, file, stat }) =>
      mode === SUBMODULE && inApps(file) && (!stat || readdirSync(join(root, file)).length === 0),
  );
  if (empty)
    throw new Error(`the submodule ${empty.file} is empty; run git submodule update --init, then run jigo again.`);
  return entries;
}

const isLink = (root, file) => lstatSync(join(root, file), { throwIfNoEntry: false })?.isSymbolicLink();

function repoFiles(root) {
  const tracked = trackedFiles(root).map(({ file }) => file);
  const added = git(root, ["ls-files", "-z", "--others", "--exclude-standard"]).split("\0").filter(Boolean);
  const found = [...new Set([...listFiles(root), ...tracked, ...added])]
    .filter((file) => !/(?:^|\/)node_modules\//.test(file))
    .toSorted();
  const isFile = (file) => statOf(root, file)?.isFile();
  return {
    files: found.filter(isFile),
    linked: found.filter((file) => inApps(file) && !isFile(file) && isLink(root, file)),
  };
}

const add = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);

class Repo {
  constructor(root) {
    this.root = root;
    const { files, linked } = repoFiles(root);
    this.files = files;
    this.found = [];
    for (const file of linked)
      this.report(
        file,
        "Replace this link with the folder it points to, or delete it; jigo does not look inside linked folders.",
      );
    this.manifests = new Map(
      files.filter((file) => /(?:^|\/)package\.json$/.test(file)).map((file) => [file, this.json(file)]),
    );
    const names = new Set(this.files.map((file) => /^apps\/([^/]+)\/./.exec(file)?.[1]).filter(Boolean));
    this.apps = [...names].map((name) => ({
      app: `apps/${name}`,
      name,
      kind: describe(`apps/${name}/x/y`, root).kind,
    }));
    this.ui = new Map(this.apps.filter(({ kind }) => UI_APPS.has(kind)).map((item) => [item.name, item]));
    this.api = new Set(this.apps.filter(({ kind }) => kind === "hono").map(({ app }) => app));
    this.strays = new Set();
    this.flows = new Map();
    for (const file of this.files) {
      const [, app, flow] = FLOW.exec(file) ?? [];
      if (app) add(this.flows, `${app}/${flow}`, file);
    }
  }

  report(file, message) {
    this.found.push(`${file}: ${message}`);
  }

  json(file) {
    try {
      return JSON.parse(this.read(file));
    } catch (error) {
      throw new Error(`${file} is not valid JSON: ${error.message}`, { cause: error });
    }
  }

  read(file) {
    return readFileSync(join(this.root, file), "utf8");
  }

  framework(file, folder) {
    const isRoot = file === "package.json";
    const { dependencies = {}, devDependencies = {} } = this.manifests.get(file);
    const all = { ...dependencies, ...devDependencies };
    const page = isRoot ? "index.html" : `${folder}/index.html`;
    if (all.vite && this.files.includes(page)) return "vite";
    const pages = ["next", "astro", "expo"].find((name) => (isRoot ? all : dependencies)[name]);
    if (pages || file.startsWith("packages/shared/")) return pages;
    return ["hono", "express", "fastify", "koa", "@nestjs/core"].find((name) => dependencies[name]);
  }

  misplacedApps() {
    for (const file of this.manifests.keys()) {
      const folder = file.slice(0, -"/package.json".length);
      if (/^apps\/[^/]+\/package\.json$/.test(file) || /(?:^|\/)(?:fixtures|vendor)\//.test(file)) continue;
      const framework = this.framework(file, folder);
      if (framework)
        this.report(
          file,
          `Move the ${framework} app from ${folder && file !== "package.json" ? folder : "the root"} to apps/<name>/; jigo checks apps only there.`,
        );
    }
    for (const file of this.files)
      if (/(?:^|\/)app\/(?:.*\/)?page\.[jt]sx?$/.test(file) && !/^apps\/[^/]+\/(?:src\/)?app\//.test(file))
        this.report(file, "Move this page into apps/<app>/src/app/, the only place jigo looks for Next pages.");
  }

  kinds() {
    for (const { app, kind } of this.apps)
      if (!kind || kind === "other")
        this.report(
          `${app}/package.json`,
          "jigo cannot tell what this app is, so it cannot find its pages or routes; depend on next, astro, expo, vite with react, or hono.",
        );
  }

  dependencies() {
    for (const [file, manifest] of this.manifests) {
      for (const name of new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })))
        if (BANNED.has(name)) this.report(file, `Remove ${name}; ${BANNED.get(name)}.`);
    }
  }

  allowed(file) {
    const e2e = E2E_TEST.exec(file);
    if (e2e && this.ui.has(e2e[1])) return "e2e";
    const api = API_TEST.exec(file);
    return api && this.api.has(api[1]) ? "vitest" : null;
  }

  stray(file) {
    const area = /^(apps\/[^/]+)\/src\/features\/[^/]+\//.exec(file);
    const homes = ["routes", "tools"].filter((name) => this.files.includes(`${area?.[0]}${name}.ts`));
    if (homes.length > 0 && this.api.has(area[1]))
      return `Move the cases that matter into ${homes.map((name) => `${area[0]}${name}.test.ts`).join(" or ")}, then delete this file.`;
    return "Delete this test file; prove the behavior in apps/<app>/e2e/<flow>.test.ts or in an API area's routes.test.ts or tools.test.ts.";
  }

  testFile(file, runner, text, code) {
    if (code.tests === 0) this.report(file, "Add a test; this file registers none.");
    this.runners(file, code, runner);
    if (code.global) this.report(`${file}:${code.global}`, runner === "e2e" ? E2E_HELP : API_HELP);
    for (const { line, message } of [...code.unrun, ...code.mocks, ...code.hidden])
      this.report(`${file}:${line}`, message);
    const lines = text.replace(/\n$/, "").split("\n").length;
    const limit = runner === "e2e" ? E2E_LINES : API_LINES;
    if (lines <= limit) return;
    const part = API_TEST.exec(file)?.[3];
    this.report(
      file,
      runner === "e2e"
        ? `Split this flow in two, each with its own flow file and test; it has ${lines} lines and the limit is ${limit}.`
        : `Move some ${part} into a second area, src/features/<area>-<part>/, with its own ${part}.ts and ${part}.test.ts, or join the cases into test.for tables when the area has one ${part.slice(0, -1)}; this file has ${lines} lines and the limit is ${limit}.`,
    );
  }

  tests() {
    for (const file of this.files) {
      const runner = this.allowed(file);
      if (!runner && TEST_NAME.test(file)) {
        this.report(file, this.stray(file));
        this.strays.add(file);
        continue;
      }
      if (!CODE.test(file) || DECLARATION.test(file)) continue;
      const text = this.read(file);
      const code = readTests(file, text);
      if (code?.broken) this.report(file, BROKEN);
      else if (runner)
        this.testFile(file, runner, text, code ?? { tests: 0, runners: [], unrun: [], mocks: [], hidden: [] });
      else if (code) this.otherCode(file, code);
    }
  }

  runners(file, code, wanted) {
    for (const item of code.runners)
      if (!fits(item, wanted)) this.report(`${file}:${item.line}`, wanted === "e2e" ? E2E_HELP : API_HELP);
  }

  otherCode(file, code) {
    if (code.registersAt !== null) {
      this.report(
        `${file}:${code.registersAt}`,
        `Move this test into an E2E, routes.test.ts or tools.test.ts file; ${SUPPORT.test(file) ? "a helper may only call test.extend" : "no other file holds tests"}.`,
      );
      this.strays.add(file);
    }
    const [, app, folder] = file.split("/");
    const wanted = folder === "e2e" && this.ui.has(app) ? "e2e" : "vitest";
    const others = code.runners.filter(({ runner }) => runner === "other");
    const known = code.runners.filter(({ runner }) => runner !== "other");
    if (isEvalCode(file)) {
      for (const { line, source } of code.registersAt === null ? code.runners : others)
        this.report(`${file}:${line}`, runnerAdvice(source));
    } else if (SUPPORT.test(file)) this.runners(file, code, wanted);
    else {
      for (const { line, source } of others)
        this.report(`${file}:${line}`, `Remove the import of ${source}; test only with e2e and vitest.`);
      if (known.length > 0 && code.registersAt === null) this.helper(file, known, wanted);
    }
    for (const { line, message } of [...code.unrun, ...code.mocks, ...code.hidden])
      this.report(`${file}:${line}`, message);
  }

  helper(file, known, wanted) {
    const main = known.find((item) => fits(item, wanted)) ?? known[0];
    this.report(`${file}:${main.line}`, helperAdvice(main, wanted));
    const side = fits(main, wanted) ? wanted : "e2e";
    this.runners(file, { runners: known.filter((item) => item !== main) }, side);
  }

  routes() {
    const areas = this.files.filter((file) => this.api.has(ROUTES.exec(file)?.[1]));
    const tools = this.files.filter((file) => this.api.has(TOOLS.exec(file)?.[1]));
    for (const file of tools) this.toolFile(file);
    for (const file of [...areas, ...tools]) {
      const test = file.replace(/\.ts$/, ".test.ts");
      if (!this.files.includes(test)) this.report(test, `Add the API test for ${file}.`);
    }
    for (const file of this.files) {
      const [, app, , part] = API_TEST.exec(file) ?? [];
      if (this.api.has(app) && !this.files.includes(file.replace(/\.test\.ts$/, ".ts")))
        this.report(file, `Delete it, or move it beside the ${part}.ts it tests; this folder has none.`);
    }
    for (const app of this.api)
      if (!areas.some((file) => file.startsWith(`${app}/`)))
        this.report(app, "jigo found no routes in this API; put them in src/features/<area>/routes.ts.");
    const areaFiles = new Set(areas);
    const types = new Map();
    for (const file of this.files)
      if (CODE.test(file) && this.api.has(file.split("/").slice(0, 2).join("/")))
        for (const name of this.routerTypes(file)) types.set(name, true);
    for (const file of this.files)
      if (
        /^apps\/[^/]+\/(?!e2e\/).*\.[cm]?[jt]sx?$/.test(file) &&
        !SUPPORT.test(file) &&
        !TEST_NAME.test(file) &&
        !areaFiles.has(file)
      )
        this.looseRoutes(file, types);
  }

  toolFile(file) {
    const { program, broken } = parse(file, this.read(file));
    if (broken) this.report(file, BROKEN);
    else if (!definesTools(program))
      this.report(
        file,
        "jigo found no MCP tool here; define one with a helper such as defineTool, with server.registerTool, or as an object with name, description and input (input: {} if it takes none), or move this code into service.ts and delete tools.ts and its test.",
      );
  }

  routerTypes(file) {
    const text = this.read(file);
    if (!ROUTER.test(text) || !/\b(?:type|interface)\b/.test(text)) return [];
    const { program, broken } = parse(file, text);
    return broken ? [] : [...typesIn(program)].filter(([, isRouter]) => isRouter).map(([name]) => name);
  }

  looseRoutes(file, types) {
    if (DECLARATION.test(file)) return;
    const text = this.read(file);
    const local = file.split("/").slice(2).join("/");
    const inApi = this.api.has(file.split("/").slice(0, 2).join("/"));
    const isApp = inApi && ["src/app.ts", "src/factory.ts"].includes(local);
    if (!(inApi ? /\.\w+\s*\(|\bHono\b/ : /\bcreateApp\b|\b(?:OpenAPI)?Hono\b/).test(text)) return;
    const { program, broken } = parse(file, text);
    if (broken) {
      this.report(file, BROKEN);
      return;
    }
    const scope = new Scope(program);
    const context = { types: new Map([...types, ...typesIn(program)]) };
    walk(program, (node) => {
      const at = () => `${file}:${lineAt(text, node.start)}`;
      if ((!isApp && buildsRouter(node)) || (!isApp && inApi && handles(node, scope, context)))
        this.report(
          at(),
          "Move these routes into src/features/<area>/routes.ts of the API app, with a routes.test.ts.",
        );
      if (isApp && handles(node, scope, context) && !APP_PATHS.has(pathOf(node)))
        this.report(
          at(),
          `Move this handler into src/features/<area>/routes.ts; ${local} may answer only ${[...APP_PATHS].join(", ")}.`,
        );
    });
  }

  pages() {
    for (const item of this.ui.values()) {
      const { pages, problems } = findPages(this.root, item, this.files);
      this.found.push(...problems);
      if (problems.length > 0)
        this.report(
          item.app,
          "jigo could not find every page, so it did not compare them with the flow files; fix the lines above, then run jigo again.",
        );
      const listed = new Map();
      for (const [key, files] of this.flows)
        if (key.startsWith(`${item.name}/`))
          for (const file of files) this.listedPages(file, problems.length > 0 ? null : pages, listed);
      for (const [page, file] of pages) {
        const flows = listed.get(page) ?? [];
        if (flows.length === 0 && problems.length === 0)
          this.report(file, `List - \`${page}\` under ## Pages in one flow file in features/${item.name}/.`);
        for (const extra of flows.slice(1))
          this.report(extra, `Remove \`${page}\` from ## Pages; ${flows[0]} already lists it; ${LEFT}.`);
      }
    }
  }

  listedPages(file, pages, listed) {
    const lines = classify(this.read(file)).map(({ line, kind }, index) => ({
      line: line.trimEnd(),
      kind,
      number: index + 1,
    }));
    const start = lines.findIndex(
      ({ line, kind }) => kind === "prose" && line.startsWith("## ") && line.slice(3).trim() === "Pages",
    );
    if (start === -1) return;
    const end = lines.findIndex(({ line, kind }, index) => index > start && kind === "prose" && /^#{1,2} /.test(line));
    const items = lines.slice(start + 1, end === -1 ? undefined : end).filter(({ line }) => line !== "");
    if (items.length === 1 && items[0].line === NO_PAGE) return;
    if (items.length === 0)
      this.report(file, `List its pages under ## Pages, one per line as - \`<page>\`, or write ${NO_PAGE}`);
    for (const { line, number } of items) {
      const page = PAGE.exec(line)?.[1];
      if (!page)
        this.report(`${file}:${number}`, `Write each page as - \`<page>\` on its own line, or only ${NO_PAGE}`);
      else if (pages && !pages.has(page))
        this.report(
          `${file}:${number}`,
          `Remove \`${page}\`, and ${LEFT}; the app has no such page. It has ${[...pages.keys()].map((name) => `\`${name}\``).join(", ")}.`,
        );
      else if (listed.get(page)?.includes(file)) this.report(`${file}:${number}`, `Remove the second \`${page}\`.`);
      else add(listed, page, file);
    }
  }

  pairs() {
    for (const [key, files] of this.flows) {
      const [app, flow] = key.split("/");
      for (const file of files.slice(1)) this.report(file, `Merge it into ${files[0]}; a flow has one flow file.`);
      const [file] = files;
      if (!this.ui.has(app)) {
        this.report(
          file,
          `Move it to features/<app>/, where <app> is a folder in apps/ that has pages${this.ui.size > 0 ? `: ${[...this.ui.keys()].join(", ")}` : ""}.`,
        );
        continue;
      }
      const test = `apps/${app}/e2e/${flow}.test.ts`;
      if (!NAME.test(flow)) {
        this.report(file, "Rename the flow file and its test to the same kebab-case name.");
        continue;
      }
      if (!this.files.includes(test)) this.report(test, `Add the end-to-end test for ${file}.`);
    }
    for (const file of this.files) {
      const [, app, flow] = E2E_TEST.exec(file) ?? [];
      if (!app || !this.ui.has(app) || this.flows.has(`${app}/${flow}`)) continue;
      if (!NAME.test(flow)) this.report(file, "Rename the test and its flow file to the same kebab-case name.");
      else this.report(file, `Add its flow file, .claude/skills/verify-<name>/features/${app}/${flow}.md.`);
    }
  }

  layout() {
    if (this.ui.size === 0) return;
    for (const { app } of this.ui.values()) this.found.push(...layoutProblems(this.root, app, this.files));
    this.found.push(...rootScriptProblems(this.root));
    for (const file of this.files)
      if (
        /(?:^|\/)e2e\.config\.[^/]+$/.test(file) &&
        !(/^apps\/[^/]+\/e2e\.config\.ts$/.test(file) && this.ui.has(file.split("/")[1]))
      )
        this.report(file, "Delete it; each app with pages has one apps/<app>/e2e.config.ts.");
    const skills = this.files.filter((file) => /^\.claude\/skills\/verify-[^/]+\/SKILL\.md$/.test(file));
    if (skills.length === 0)
      this.report(".claude/skills/verify-<name>/SKILL.md", "Add the verify skill that holds the app's flow files.");
    for (const skill of skills) {
      const notes = skill.replace("SKILL.md", "references/e2e.md");
      if (!this.files.includes(notes)) this.report(notes, "Add the app's end-to-end notes.");
      if (!/\]\((?:\.\/)?references\/e2e\.md(?:#[^)]*)?\)/.test(this.read(skill)))
        this.report(skill, "Link references/e2e.md.");
    }
  }

  check() {
    this.misplacedApps();
    if (this.apps.length === 0) return this.found;
    requireParser();
    this.kinds();
    this.dependencies();
    this.tests();
    this.pairs();
    this.pages();
    this.routes();
    this.layout();
    const { files, manifests, strays } = this;
    this.found.push(...evalProblems({ files, manifests, strays, read: (file) => this.read(file) }, this.found));
    return [...new Set(this.found)];
  }
}

function fits({ runner, source }, wanted) {
  if (runner !== "local") return runner === wanted;
  return wanted === "e2e" ? E2E_FIXTURE.test(source) : !IN_E2E.test(source);
}

function helperAdvice(item, wanted) {
  const { source } = item;
  if (fits(item, wanted)) return `Rename this file to <name>.fixture.ts; only tests and fixtures import ${source}.`;
  if (wanted === "e2e") return `Rename this file to <name>.fixture.ts and import test from e2e instead of ${source}.`;
  return `Move this file to apps/<app>/e2e/<name>.fixture.ts; only tests and fixtures there import ${source}.`;
}

function buildsRouter(node) {
  const callee = bare(node.callee);
  if (node.type === "NewExpression") return /^(?:OpenAPI)?Hono$/.test(callee.name ?? memberName(callee) ?? "");
  return node.type === "CallExpression" && memberName(callee) === "createApp";
}

const ROUTER = /\b(?:Hono|OpenAPIHono|Express|Router|createApp|createRouter)\b/;

const lastName = (node) => node?.name ?? node?.right?.name ?? memberName(node);

function namesRouter(type, types) {
  if (type?.type === "TSTypeAnnotation" || type?.type === "TSParenthesizedType")
    return namesRouter(type.typeAnnotation, types);
  if (type?.type === "TSUnionType" || type?.type === "TSIntersectionType")
    return type.types.some((item) => namesRouter(item, types));
  if (type?.type !== "TSTypeReference" && type?.type !== "TSInterfaceHeritage") return false;
  const name = lastName(type.typeName ?? type.expression);
  const [made] = type.typeArguments?.params ?? [];
  if (name === "ReturnType" && made?.type === "TSTypeQuery") return ROUTER.test(lastName(made.exprName) ?? "");
  return types.get(name) ?? ROUTER.test(name ?? "");
}

export function typesIn(program) {
  const found = new Map();
  for (const item of program.body) {
    const node = item.declaration ?? item;
    if (node.type === "TSTypeAliasDeclaration") found.set(node.id.name, namesRouter(node.typeAnnotation, found));
    if (node.type === "TSInterfaceDeclaration")
      found.set(
        node.id.name,
        node.extends.some((base) => namesRouter(base, found)),
      );
  }
  return found;
}

function typedRouter(param, types) {
  const annotation = param.typeAnnotation ?? param.left?.typeAnnotation;
  return Boolean(annotation) && namesRouter(annotation, types);
}

export function isRouter(input, scope, context, seen = new Set()) {
  const node = chainRoot(input);
  if (buildsRouter(node ?? {})) return true;
  if (node?.type === "CallExpression") return /^(?:express|Router|createApp)$/.test(bare(node.callee).name ?? "");
  const binding = node?.type === "Identifier" ? scope.find(node) : null;
  if (!binding || seen.has(binding)) return false;
  if (binding.from !== undefined) return /(?:^|\/)(?:app|routes)(?:\.[jt]s)?$/.test(binding.from);
  if (binding.param) return typedRouter(binding.param, context.types);
  return isRouter(binding.init, scope, context, new Set([...seen, binding]));
}

function pathOf(node) {
  const method = memberName(bare(node.callee));
  return method === "openapi" ? null : textOf(node.arguments[method === "on" ? 1 : 0]);
}

function handles(node, scope, context) {
  const callee = node.type === "CallExpression" ? bare(node.callee) : null;
  if (memberName(callee) === "basePath") return isRouter(callee.object, scope, context);
  if (!METHODS.has(memberName(callee)) || node.arguments.length < 2) return false;
  if (isRouter(callee.object, scope, context)) return true;
  return (pathOf(node) ?? "").startsWith("/") && answers(node.arguments.at(-1));
}

export const appTestProblems = (root) => new Repo(root).check();
