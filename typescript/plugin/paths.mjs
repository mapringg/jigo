import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

const roots = new Map();
const OTHER_STACKS = [
  "vue",
  "nuxt",
  "svelte",
  "@sveltejs/kit",
  "solid-js",
  "@angular/core",
  "preact",
  "lit",
  "vite",
  "express",
  "fastify",
  "koa",
  "@nestjs/core",
  "react-native",
];
const kinds = new Map();

function repoRoot(filename) {
  const start = dirname(filename);
  if (roots.has(start)) return roots.get(start);
  let root = null;
  for (let dir = start; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) {
      root = dir;
      break;
    }
    if (dirname(dir) === dir) break;
  }
  roots.set(start, root);
  return root;
}

export function locate(filename) {
  const root = repoRoot(filename);
  if (!root) return null;
  return describe(relative(root, filename).split(sep).join("/"), root);
}

const target = (value) =>
  typeof value === "string" ? value : typeof value?.default === "string" ? value.default : null;

function packageInfo(root, base) {
  const key = `${root}\0${base}`;
  if (kinds.has(key)) return kinds.get(key);
  const path = join(root ?? "", base, "package.json");
  const manifest = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  const kind =
    ["next", "astro", "expo"].find((name) => deps[name]) ??
    (deps.vite && deps.react ? "vite" : null) ??
    (manifest.dependencies?.hono ? "hono" : null) ??
    (OTHER_STACKS.some((name) => deps[name]) ? "other" : null);
  const imports = manifest.imports ?? {};
  const source = /^\.\/([^*]+)\/\*$/.exec(target(imports["#/*"]) ?? "")?.[1] ?? "src";
  const info = { kind, source, imports };
  kinds.set(key, info);
  return info;
}

function canonical(local, source) {
  if (source === "src") return local;
  if (local.startsWith(`${source}/`)) return `src/${local.slice(source.length + 1)}`;
  return local.startsWith("src/") ? `outside-${local}` : local;
}

export function describe(rel, root = null) {
  const parts = rel.split("/");
  const grouped = (parts[0] === "apps" || parts[0] === "packages") && parts.length > 2;
  const base = grouped ? `${parts[0]}/${parts[1]}` : null;
  const info = grouped ? packageInfo(root, base) : null;
  const local = grouped ? canonical(parts.slice(2).join("/"), info.source) : rel;
  const app = parts[0] === "apps" && grouped ? parts[1] : null;
  return {
    root,
    rel,
    name: parts.at(-1),
    app,
    kind: app ? info.kind : null,
    pkg: parts[0] === "packages" && grouped ? parts[1] : null,
    base,
    local,
    feature: /^src\/features\/([^/]+)\//.exec(local)?.[1] ?? null,
  };
}

export function ownedPath(where, glob) {
  if (glob.includes("*") || !glob.startsWith("src/") || !where.base) return glob;
  const { imports, source } = packageInfo(where.root, where.base);
  const alias = `#/${glob.slice(4)}`;
  const mapped = target(imports[alias]) ?? target(imports[alias.replace(/\.[cm]?[jt]sx?$/, "")]);
  return mapped?.startsWith("./") ? canonical(mapped.slice(2), source) : glob;
}

export function ownedTargets(root, base) {
  const { imports, source } = packageInfo(root, base);
  return new Set(
    Object.entries(imports)
      .filter(([key]) => !key.includes("*"))
      .map(([, value]) => target(value))
      .filter((path) => path?.startsWith("./"))
      .map((path) => canonical(path.slice(2), source)),
  );
}

export const UI_APPS = new Set(["next", "vite", "expo", "astro"]);

export function stem(name) {
  return name.replace(/\.(?:[cm]?[jt]sx?|astro)$/, "");
}

export function inside(local, prefix) {
  return local === prefix || local.startsWith(`${prefix}/`);
}

export function isTest(name) {
  return /\.test\.[cm]?[jt]sx?$/.test(name);
}

export const DATABASE_SUITE = /\.(mongo|redis)\.test\.[cm]?[jt]sx?$/;

export function testedStem(name) {
  return /^(.+?)(?:\.(?:browser|mongo|redis))?\.test\.[cm]?[jt]sx?$/.exec(name)?.[1] ?? null;
}

export function isTestSupport(name) {
  return isTest(name) || /\.(?:fixture|test-utils)\.[cm]?[jt]sx?$/.test(name);
}

const isSpec = (name) => /\.spec\.[cm]?[jt]sx?$/.test(name);
const inE2e = (rel) => /(?:^|\/)e2e\//.test(rel);

function relPath(filename) {
  return locate(filename)?.rel ?? filename.split(/[\\/]/).join("/");
}

export function isTestFile(filename) {
  const rel = relPath(filename);
  const name = rel.split("/").at(-1);
  return isTestSupport(name) || isSpec(name) || inE2e(rel);
}

export function isE2eHelper(filename) {
  const rel = relPath(filename);
  const name = rel.split("/").at(-1);
  return inE2e(rel) && !isTest(name) && !isSpec(name);
}

export function rootName(node) {
  let current = node;
  while (current.type === "MemberExpression" || current.type === "CallExpression")
    current = current.type === "CallExpression" ? current.callee : current.object;
  return current.type === "Identifier" ? current.name : null;
}

export function globalReferences(context, program, names) {
  const scope = context.sourceCode.getScope(program);
  const builtins = [...names].flatMap((name) => {
    const variable = scope.set.get(name);
    return variable && variable.defs.length === 0 ? variable.references : [];
  });
  return [...scope.through, ...builtins].filter((reference) => names.has(reference.identifier.name));
}

export function isGenerated(name) {
  return /\.d\.[cm]?ts$/.test(name) || /\.gen\.[cm]?[jt]sx?$/.test(name);
}

function moduleName(node) {
  return node?.type === "Literal" && typeof node.value === "string" ? node.value : null;
}

function aliasPath(source) {
  return source.startsWith("#/") ? source.replace(/\.(?:[cm]?[jt]s|[jt]sx)$/, "") : source;
}

export function moduleVisitors(callback) {
  return {
    ImportDeclaration(node) {
      callback(aliasPath(node.source.value), node, node.specifiers);
    },
    ExportNamedDeclaration(node) {
      if (node.source) callback(aliasPath(node.source.value), node, node.specifiers);
    },
    ExportAllDeclaration(node) {
      callback(aliasPath(node.source.value), node, []);
    },
    ImportExpression(node) {
      const name = moduleName(node.source);
      if (name) callback(aliasPath(name), node, []);
    },
  };
}

export function importedName(specifier) {
  if (specifier.type === "ImportSpecifier") return specifier.imported.name ?? specifier.imported.value;
  if (specifier.type === "ExportSpecifier") return specifier.local.name ?? specifier.local.value;
  return null;
}

function patternIds(pattern) {
  if (!pattern) return [];
  if (pattern.type === "Identifier") return [pattern];
  if (pattern.type === "ObjectPattern")
    return pattern.properties.flatMap((item) => patternIds(item.type === "RestElement" ? item.argument : item.value));
  if (pattern.type === "ArrayPattern") return pattern.elements.flatMap((item) => patternIds(item));
  if (pattern.type === "RestElement") return patternIds(pattern.argument);
  if (pattern.type === "AssignmentPattern") return patternIds(pattern.left);
  return [];
}

export function exportedIds(node) {
  if (node.declaration?.type === "VariableDeclaration")
    return node.declaration.declarations.flatMap((item) => patternIds(item.id));
  if (node.declaration?.id) return [node.declaration.id];
  return (node.specifiers ?? []).map((specifier) => specifier.exported);
}

export function anchorFor(path, lintable) {
  for (let dir = path; ; dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "") {
    const prefix = dir ? `${dir}/` : "";
    const hit = lintable.find((file) => file.startsWith(prefix));
    if (hit) return hit;
    if (!dir) return null;
  }
}

const CACHE_MS = 2000;

export function cachedScan(scan) {
  const scans = new Map();
  return (root) => {
    const cached = scans.get(root);
    if (cached && Date.now() - cached.time < CACHE_MS) return cached.findings;
    const findings = scan(root);
    scans.set(root, { time: Date.now(), findings });
    return findings;
  };
}

export function addFindings(findings, lintable, rel, problems) {
  const anchor = anchorFor(rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "", lintable);
  if (!anchor || problems.length === 0) return;
  findings.set(anchor, [...(findings.get(anchor) ?? []), ...problems.map((message) => `${rel}: ${message}`)]);
}

export const repoRule = (description, findingsFor) => ({
  meta: { type: "problem", docs: { description } },
  create(context) {
    const where = locate(context.filename);
    if (!where) return {};
    return {
      Program(node) {
        for (const message of findingsFor(where.root).get(where.rel) ?? []) context.report({ node, message });
      },
    };
  },
});
