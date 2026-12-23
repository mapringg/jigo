import { readFileSync } from "node:fs";
import { join } from "node:path";

import { BROKEN, bare, keyOf, parse, textOf, walk } from "./source.mjs";

const TANSTACK = "@tanstack/react-router";
const PLUGIN = "@tanstack/router-plugin/vite";
const PLUGIN_NAMES = new Set(["tanstackRouter", "tanStackRouterVite", "TanStackRouterVite"]);
const ROUTES_IN = /^(?:\.\/)?src\/app\/?$/;
const PLUGIN_HELP = `Set the pages folder with tanstackRouter({ routesDirectory: "src/app" }) from ${PLUGIN}, its options written inline, so jigo finds every page.`;
const FILE_RULES = [
  "virtualRouteConfig",
  "routeFilePrefix",
  "routeFileIgnorePrefix",
  "routeFileIgnorePattern",
  "indexToken",
  "routeToken",
];
const VITE_CONFIG = /^vite\.config\.[cm]?[jt]s$/;
const SCRIPT = /\.[cm]?[jt]sx?$/;
const ROUTE_FILE = /\.[jt]sx?$/;
const TEST = /\.(?:test|spec)\.[jt]sx?$/;
const VIRTUAL = /(?:^|\/)__virtual\.[cm]?[jt]s$/;
const OLD_SUFFIX = /[./](component|errorComponent|notFoundComponent|pendingComponent|loader)$/;
const GROUP = /^\([^()]+\)$/;
const EXPO_JSON = /^app(?:\.config)?\.json$/;
const EXPO_CODE = /^app\.config\.[cm]?[jt]s$/;
const EXPO_ROOT = /^(?:package\.json|(?:app|babel|metro)\.config\.[cm]?[jt]s)$/;
const EXPO_SPECIAL = /^(?:\+html|\+native-intent)$/;
const EXPO_GROUP = /\([^\\/]+\)/;

const pathOf = (segments) => `/${segments.join("/")}`;

class Router {
  constructor(root, app, files) {
    this.root = root;
    this.app = app;
    this.files = files.map((file) => file.slice(app.length + 1));
    this.pages = new Map();
    this.problems = [];
  }

  report(file, message) {
    this.problems.push(`${this.app}/${file}: ${message}`);
  }

  read(file) {
    return readFileSync(join(this.root, this.app, file), "utf8");
  }

  program(file) {
    const { program, broken } = parse(file, this.read(file));
    if (broken) this.report(file, BROKEN);
    return broken ? null : program;
  }

  json(file) {
    try {
      const value = JSON.parse(this.read(file));
      if (value && typeof value === "object" && !Array.isArray(value)) return value;
    } catch {}
    this.report(file, "Write a valid JSON object in it; jigo cannot read this file.");
    return null;
  }

  add(page, file) {
    if (!this.pages.has(page)) this.pages.set(page, `${this.app}/${file}`);
  }

  routeFiles() {
    return this.files
      .filter((file) => file.startsWith("src/app/") && !TEST.test(file))
      .map((file) => ({ file, local: file.slice("src/app/".length) }));
  }

  result() {
    return { pages: this.pages, problems: this.problems };
  }
}

function imported(program, source) {
  return program.body
    .filter((node) => node.source?.value === source && node.importKind !== "type" && node.exportKind !== "type")
    .flatMap((node) => {
      if (node.type === "ExportAllDeclaration") return [{ name: "*" }];
      return node.specifiers
        .filter(({ importKind, exportKind }) => importKind !== "type" && exportKind !== "type")
        .map(({ type, imported: from, local }) => ({
          name: type === "ImportNamespaceSpecifier" ? "*" : ((from ?? local).name ?? (from ?? local).value),
          local: local.name,
        }));
    });
}

class TanStack extends Router {
  configured() {
    const file = this.files.find((name) => VITE_CONFIG.test(name));
    if (!file) {
      this.report("vite.config.ts", PLUGIN_HELP);
      return;
    }
    const program = this.program(file);
    if (!program) return;
    const names = new Set(imported(program, PLUGIN).map(({ name, local }) => (PLUGIN_NAMES.has(name) ? local : null)));
    const calls = [];
    walk(program, (node) => {
      if (node.type === "CallExpression" && names.has(bare(node.callee).name)) calls.push(node);
    });
    const options = calls.length === 1 ? bare(calls[0].arguments[0]) : null;
    const inline = options?.type === "ObjectExpression" ? options.properties : [];
    const folder = inline.find((item) => keyOf(item) === "routesDirectory");
    const isPlain = calls.length === 1 && inline.every((item) => item.type === "Property" && !item.computed);
    const generator = this.generator();
    const isSet = folder ? ROUTES_IN.test(textOf(folder.value) ?? "") : generator;
    if (!isPlain || !isSet || (options && options.type !== "ObjectExpression")) this.report(file, PLUGIN_HELP);
    this.fileRules(file, inline.map(keyOf));
  }

  generator() {
    const file = "tsr.config.json";
    if (!this.files.includes(file)) return false;
    const config = this.json(file);
    if (!config) return false;
    const isSet = ROUTES_IN.test(config.routesDirectory ?? "");
    if (!isSet) this.report(file, 'Set "routesDirectory": "./src/app".');
    this.fileRules(file, Object.keys(config));
    return isSet;
  }

  fileRules(file, names) {
    for (const name of FILE_RULES)
      if (names.includes(name))
        this.report(file, `Remove ${name} and use TanStack's own file names, so jigo finds every page.`);
  }

  codeRoutes() {
    for (const file of this.files.filter((name) => name.startsWith("src/") && SCRIPT.test(name))) {
      if (!this.read(file).includes(TANSTACK)) continue;
      const program = this.program(file);
      for (const { name } of program ? imported(program, TANSTACK) : [])
        if (name === "*") this.report(file, `Import names from ${TANSTACK} one by one, so jigo sees every route.`);
        else if (["createRoute", "Route"].includes(name))
          this.report(file, `Make each route of ${name} a file in src/app/, the only place jigo looks for pages.`);
    }
  }

  exportsRoute(file) {
    const program = this.program(file);
    if (!program) return true;
    return program.body.some((node) => {
      if (node.type !== "ExportNamedDeclaration") return false;
      const route = node.declaration?.declarations?.find(({ id }) => id.name === "Route");
      let call = bare(route?.init);
      while (call?.type === "CallExpression") call = bare(call.callee);
      return /^create(?:File|LazyFile)Route$/.test(call?.name ?? "");
    });
  }

  segments(file, local) {
    const name = local.replace(ROUTE_FILE, "");
    const suffix = OLD_SUFFIX.exec(`/${name}`)?.[1];
    if (suffix)
      return this.report(
        file,
        `Move the ${suffix} into the route's own file${suffix === "loader" ? "" : " or its .lazy.tsx file"}.`,
      );
    if (/[[\]]/.test(name.replaceAll("[.]", "")))
      return this.report(file, "Rename it without [ ], which only [.] may use, so jigo can read its address.");
    return this.pathOf(name);
  }

  pathOf(name) {
    const parts = name
      .split(/(?<!\[)[./](?!\])/)
      .map((part) => part.replaceAll("[.]", "."))
      .filter(Boolean);
    if (parts.length > 1 && parts.at(-1) === "lazy") parts.pop();
    return parts;
  }

  page(file, local) {
    const parts = this.segments(file, local);
    if (!parts || parts[0] === "__root") return;
    if (!this.exportsRoute(file)) {
      this.report(
        file,
        `Export const Route = createFileRoute(...)({ ... }) from it, or start its name with -, so it is clear whether it is a page.`,
      );
      return;
    }
    const last = parts.at(-1);
    if (last === "route") parts.pop();
    const owner = parts.at(-1);
    if (GROUP.test(last) || parts.some((part) => /[()]/.test(part) && !GROUP.test(part))) {
      this.report(file, "Use (group) only as a whole folder name, so jigo can read its address.");
      return;
    }
    if (owner === "index") parts.pop();
    const shown = parts.filter((part) => !part.startsWith("_") && !GROUP.test(part));
    if (shown.length > 0 || owner === "index") this.add(pathOf(shown.map((part) => part.replace(/_$/, ""))), file);
  }

  find() {
    this.configured();
    this.codeRoutes();
    for (const { file, local } of this.routeFiles()) {
      if (local.split("/").some((part) => /^[-.]/.test(part))) continue;
      if (VIRTUAL.test(local)) this.report(file, "Delete it and make each route a file, so jigo finds every page.");
      else if (ROUTE_FILE.test(local)) this.page(file, local);
    }
    return this.result();
  }
}

const writtenKey = (entry) => (entry.computed ? textOf(entry.key) : keyOf(entry));
const isOff = ({ type, name, value }) =>
  type === "Literal" ? value === null || value === false : type === "Identifier" && name === "undefined";

class Expo extends Router {
  configured() {
    for (const file of this.files) {
      if (file.startsWith("app/"))
        this.report(file, `Move it into ${this.app}/src/app/, the only place jigo looks for pages.`);
      if (
        (EXPO_JSON.test(file) && this.jsonRoot(file)) ||
        (EXPO_CODE.test(file) && this.codeRoot(file)) ||
        (EXPO_ROOT.test(file) && this.read(file).includes("EXPO_ROUTER_APP_ROOT"))
      )
        this.report(file, "Remove the router's root option and keep every page in src/app/, so jigo finds it.");
      if (SCRIPT.test(file) && /\bExpoRoot\b/.test(this.read(file)))
        this.report(file, "Start the app from expo-router/entry instead of ExpoRoot, so src/app/ holds every page.");
    }
  }

  jsonRoot(file) {
    const config = this.json(file);
    const expo = config?.expo ?? config;
    const plugin = [expo?.plugins ?? []].flat().find((item) => Array.isArray(item) && item[0] === "expo-router");
    return Boolean(plugin?.[1]?.root ?? expo?.extra?.router?.root);
  }

  codeRoot(file) {
    const program = this.program(file);
    const options = [];
    walk(program ?? { type: "Program", body: [] }, (node, ancestors) => {
      if (node.type === "ArrayExpression" && textOf(node.elements[0]) === "expo-router")
        options.push(bare(node.elements[1]));
      if (node.type === "Property" && ancestors.at(-1)?.type === "ObjectExpression" && writtenKey(node) === "router")
        options.push(bare(node.value));
    });
    return options.some(
      (item) =>
        item &&
        !isOff(item) &&
        (item.type !== "ObjectExpression" || item.properties.some((entry) => (writtenKey(entry) ?? "root") === "root")),
    );
  }

  hasScreen(file) {
    const program = this.program(file);
    if (!program) return true;
    return program.body.some(
      (node) =>
        node.type === "ExportDefaultDeclaration" ||
        (node.type === "ExportNamedDeclaration" &&
          node.specifiers.some(({ exported }) => (exported.name ?? exported.value) === "default")),
    );
  }

  page(file, local) {
    const path = local.replace(/\.[jt]sx?$/, "").replace(/\.(?:android|ios|native|web)$/, "");
    const parts = path.split("/");
    const name = parts.at(-1);
    if (name === "_layout" || name.endsWith("+api") || name === "+middleware") return;
    if (parts.length === 1 && EXPO_SPECIAL.test(name)) return;
    if (name.startsWith("+") && name !== "+not-found") {
      this.report(file, "Rename it without the +; Expo Router has no such file.");
      return;
    }
    if (GROUP.test(name)) {
      this.report(file, "Use (group) only as a folder name; Expo Router refuses a file with that name.");
      return;
    }
    if (!this.hasScreen(file)) {
      this.report(
        file,
        "Export its screen as default, or move it out of src/app/, where Expo makes every file a page.",
      );
      return;
    }
    if (name === "index") parts.pop();
    this.add(pathOf(parts.filter((part) => !EXPO_GROUP.test(part))), file);
  }

  find() {
    this.configured();
    for (const { file, local } of this.routeFiles()) if (/\.[jt]sx?$/.test(local)) this.page(file, local);
    return this.result();
  }
}

export const tanstackPages = (root, app, files) => new TanStack(root, app, files).find();
export const expoRouterPages = (root, app, files) => new Expo(root, app, files).find();
