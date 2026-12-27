import { answers } from "../../core/source.mjs";
import { isOauthArea } from "./oauth.mjs";
import { locate } from "./paths.mjs";

export const METHODS = new Set(["get", "post", "patch", "delete"]);
export const REJECTED = new Set(["put", "head", "options", "query", "on", "all"]);
export const FUNCTION = new Set(["FunctionExpression", "ArrowFunctionExpression"]);

export function property(node) {
  if (node?.type !== "MemberExpression") return null;
  return node.computed ? stringValue(node.property) : node.property.name;
}

export function keyName(item) {
  if (item.type !== "Property" || item.computed) return null;
  return item.key.name ?? item.key.value;
}

export function calls(node, name) {
  return node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name;
}

export function stringValue(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

function chainRoot(node) {
  let current = node;
  while (current?.type === "CallExpression" && current.callee.type === "MemberExpression") {
    if (property(current.callee) === "createApp") return true;
    current = current.callee.object;
  }
  return current?.type === "Identifier" ? current.name : false;
}

function isApp(node) {
  if (node?.type === "NewExpression") return node.callee.type === "Identifier" && node.callee.name === "Hono";
  return chainRoot(node) === true;
}

export function together(...parts) {
  const visitors = {};
  for (const [name, visit] of parts.flatMap(Object.entries)) (visitors[name] ??= []).push(visit);
  return Object.fromEntries(
    Object.entries(visitors).map(([name, visits]) => [name, (node) => visits.forEach((visit) => visit(node))]),
  );
}

export function honoRule(description, build) {
  return {
    meta: { type: "problem", docs: { description } },
    create(context) {
      const where = locate(context.filename);
      if (where?.kind !== "hono") return {};
      return build({
        context,
        where,
        routes: /^src\/features\/[^/]+\/routes\.ts$/.test(where.local),
        tools: /^src\/features\/[^/]+\/tools\.ts$/.test(where.local),
        app: where.local === "src/app.ts",
        protocol: isOauthArea(where),
        report: (node, message) => context.report({ node, message }),
      });
    },
  };
}

export const contextName = (fn) => (fn?.params[0]?.type === "Identifier" ? fn.params[0].name : null);

function definition(call) {
  if (call?.type !== "CallExpression") return null;
  if (property(call.callee) === "defineHandler") return { call, options: null, member: call.callee };
  if (call.callee.type !== "CallExpression" || property(call.callee.callee) !== "defineHandler") return null;
  return { call, options: call.callee.arguments[0] ?? null, member: call.callee.callee };
}

export function handlerOf(node) {
  const last = node.arguments.at(-1);
  const isConverted = last?.type === "CallExpression" && property(last.callee) === "respondWith";
  const found = definition(isConverted ? last.callee.object : last);
  if (!found) return null;
  return {
    ...found,
    handler: found.call.arguments.at(-1),
    middleware: [...node.arguments.slice(1, -1), ...found.call.arguments.slice(0, -1)],
    respond: isConverted ? last.arguments[0] : null,
    option: (name) => found.options?.properties?.find((item) => keyName(item) === name)?.value ?? null,
  };
}

export function routeRule(description, check, { extra = () => ({}), app = false } = {}) {
  return honoRule(description, (scope) => {
    const isChecked = scope.routes || (app && scope.app);
    if (!isChecked) return {};
    const routers = new Set();
    const others = new Set();
    const isRoute = (node) => {
      const root = chainRoot(node.callee.object);
      if (root === true || routers.has(root)) return true;
      const hasPath = node.arguments.slice(0, 2).some((arg) => stringValue(arg)?.startsWith("/"));
      return hasPath && !others.has(root) && answers(node.arguments.at(-1));
    };
    return {
      ...extra(scope, routers),
      VariableDeclarator(node) {
        if (node.id.type !== "Identifier") return;
        if (isApp(node.init)) routers.add(node.id.name);
        if (calls(node.init, "express")) others.add(node.id.name);
      },
      CallExpression(node) {
        const method = property(node.callee);
        if ((METHODS.has(method) || REJECTED.has(method)) && isRoute(node)) check(node, method, scope);
      },
    };
  });
}
