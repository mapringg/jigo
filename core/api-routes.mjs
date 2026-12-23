import { readFileSync } from "node:fs";
import { join } from "node:path";

import { APP_PATHS, METHODS, isRouter, typesIn } from "./app-tests.mjs";
import { Scope, chainRoot } from "./scope.mjs";
import { FUNCTIONS, bare, lineAt, memberName, parse, textOf, walk } from "./source.mjs";

const AREA = /(?:^|\/)([^/]+)\/routes(?:\.[jt]s)?$/;

const joined = (prefix, path) =>
  path === "/" ? prefix || "/" : `${prefix.replace(/\/$/, "")}/${path.replace(/^\//, "")}`;

function methodsOf(name, args) {
  if (name !== "on") return [name.toUpperCase()];
  const [first] = args;
  const names = bare(first)?.type === "ArrayExpression" ? bare(first).elements.map(textOf) : [textOf(first)];
  return names.includes(null) ? null : names.map((method) => method.toUpperCase());
}

function mountOf([path, router], scope) {
  const prefix = textOf(path);
  const node = bare(router);
  const made = node?.type === "CallExpression" ? bare(node.callee) : node;
  const binding = made?.type === "Identifier" ? scope.find(made) : null;
  if (prefix === null || !binding || binding.param) return null;
  if (binding.from === undefined) return { prefix, name: made.name };
  const area = AREA.exec(binding.from)?.[1];
  return area ? { prefix, area, name: binding.name } : null;
}

function nameOf(identifier, scope) {
  const param = scope.find(identifier)?.param;
  return param ? `${identifier.name}@${param.start}` : identifier.name;
}

function ownerOf(router, ancestors, scope) {
  const root = chainRoot(router);
  if (root?.type === "Identifier") return nameOf(root, scope);
  const holder = ancestors.findLast(({ type }) => type === "VariableDeclarator" || type === "FunctionDeclaration");
  return holder?.id?.name ?? null;
}

function helpersIn(program) {
  const helpers = new Map();
  walk(program, (node) => {
    const made = node.type === "VariableDeclarator" ? bare(node.init) : node;
    if (FUNCTIONS.has(made?.type) && node.id?.name) helpers.set(node.id.name, made);
  });
  return helpers;
}

function readRouters(root, file) {
  const text = readFileSync(join(root, file), "utf8");
  const { program, broken } = parse(file, text);
  if (broken) return { calls: [], unread: [file], aliases: new Map() };
  const scope = new Scope(program);
  const context = { types: typesIn(program) };
  const read = { calls: [], unread: [], aliases: new Map() };
  const helpers = helpersIn(program);
  let hasBase = false;
  walk(program, (node, ancestors) => {
    const source = node.type === "VariableDeclarator" ? chainRoot(node.init) : null;
    if (source?.type === "Identifier" && node.id.name) read.aliases.set(node.id.name, nameOf(source, scope));
    const callee = node.type === "CallExpression" ? bare(node.callee) : null;
    for (const [at, param] of (helpers.get(callee?.name)?.params ?? []).entries()) {
      const taken = param.left ?? param;
      const given = node.arguments[at];
      if (taken.type !== "Identifier" || !isRouter(taken, scope, context) || !isRouter(given, scope, context)) continue;
      const mount = { prefix: "/", name: nameOf(taken, scope) };
      read.calls.push({ owner: ownerOf(given, ancestors, scope), mount });
    }
    const name = memberName(callee);
    if (name === "basePath") hasBase = true;
    if (!["route", "mount", "basePath"].includes(name) && !METHODS.has(name)) return;
    if (!isRouter(callee.object, scope, context)) return;
    const args = node.arguments;
    const path = textOf(args[name === "on" ? 1 : 0]);
    const methods = METHODS.has(name) && path !== null ? methodsOf(name, args) : null;
    const mount = name === "route" ? mountOf(args, scope) : null;
    if (mount || methods) read.calls.push({ owner: ownerOf(callee.object, ancestors, scope), mount, methods, path });
    else read.unread.push(`${file}:${lineAt(text, callee.property.start)}`);
  });
  return hasBase ? { ...read, calls: [] } : read;
}

export function findRoutes(root, app, files) {
  const start = `${app}/src/app.ts`;
  const areas = files.filter(
    (file) => file.startsWith(`${app}/`) && /^src\/features\/[^/]+\/routes\.ts$/.test(file.slice(app.length + 1)),
  );
  if (!files.includes(start)) return { routes: new Set(), unread: [start] };
  const routers = new Map([start, ...areas].map((file) => [file, readRouters(root, file)]));
  const routes = new Set();
  const unread = new Set([...routers.values()].flatMap((router) => router.unread));
  const visited = new Set();
  const nameIn = (file, name) => {
    const aliases = routers.get(file)?.aliases;
    let current = name;
    for (const seen = new Set(); aliases?.has(current) && !seen.has(current); current = aliases.get(current))
      seen.add(current);
    return current;
  };
  const visit = (file, name, prefix, above) => {
    const owner = nameIn(file, name);
    const key = `${file} ${owner}`;
    if (above.includes(key)) return;
    visited.add(key);
    const calls = routers.get(file)?.calls.filter((call) => nameIn(file, call.owner) === owner) ?? [];
    if (calls.length === 0) unread.add(file);
    for (const { mount, methods, path } of calls)
      if (mount) {
        const next = mount.area ? `${app}/src/features/${mount.area}/routes.ts` : file;
        visit(next, mount.name, joined(prefix, mount.prefix), [...above, key]);
      } else if (file !== start || !APP_PATHS.has(joined(prefix, path)))
        for (const method of methods) routes.add(`${method} ${joined(prefix, path)}`);
  };
  const { calls } = routers.get(start);
  const mounted = new Set(
    calls.filter(({ mount }) => mount && !mount.area).map(({ mount }) => nameIn(start, mount.name)),
  );
  const roots = new Set(calls.map(({ owner }) => nameIn(start, owner)).filter((owner) => !mounted.has(owner)));
  if (roots.size === 0) unread.add(start);
  for (const root of roots) visit(start, root, "", []);
  for (const area of areas)
    if (routers.get(area).calls.some(({ owner }) => !visited.has(`${area} ${nameIn(area, owner)}`))) unread.add(area);
  return { routes, unread: [...unread].toSorted() };
}
