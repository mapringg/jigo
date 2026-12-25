import { walk } from "../../core/source.mjs";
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
  if (current?.type === "CallExpression" && current.callee.type === "Identifier") return `${current.callee.name}()`;
  return current?.type === "Identifier" ? current.name : false;
}

function returnedBy(fn) {
  if (fn.body?.type !== "BlockStatement") return [fn.body];
  return fn.body.body.filter(({ type }) => type === "ReturnStatement").map(({ argument }) => argument);
}

function isTypedRouter({ typeAnnotation }) {
  let isFound = false;
  if (typeAnnotation)
    walk(typeAnnotation, ({ name }) => {
      isFound ||= name === "Hono" || name === "createApp";
    });
  return isFound;
}

function localRouters(program) {
  const found = new Set();
  walk(program, (node) => {
    const fn = node.type === "VariableDeclarator" ? node.init : node;
    if (!FUNCTION.has(fn?.type) && fn?.type !== "FunctionDeclaration") return;
    for (const param of fn.params) if (param.type === "Identifier" && isTypedRouter(param)) found.add(param.name);
    if (node.id?.name && returnedBy(fn).some(isApp)) found.add(`${node.id.name}()`);
  });
  return found;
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
    const isRouter = (object) => {
      const root = chainRoot(object);
      return root === true || routers.has(root);
    };
    return {
      ...extra(scope, routers),
      Program(node) {
        for (const name of localRouters(node)) routers.add(name);
      },
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && node.init && (isApp(node.init) || isRouter(node.init)))
          routers.add(node.id.name);
      },
      CallExpression(node) {
        const method = property(node.callee);
        if ((METHODS.has(method) || REJECTED.has(method)) && isRouter(node.callee.object)) check(node, method, scope);
      },
    };
  });
}
