import { collectsTools, definesTool } from "../../core/mcp-tools.mjs";
import { FUNCTION, METHODS, REJECTED, handlerOf, honoRule, keyName, property, routeRule, together } from "./hono.mjs";

const CHAIN = new Set([
  "get",
  "post",
  "patch",
  "delete",
  "put",
  "head",
  "options",
  "query",
  "on",
  "all",
  "route",
  "use",
  "onError",
  "notFound",
  "basePath",
]);
const MAX_LINES = 10;

const DESCRIPTION =
  "Write each route as factory.defineHandler with a small inline handler on one chain, because separate handlers hide their checks and lose the client's route types.";

const SHAPE =
  "Write this route as factory.defineHandler({ param, query, json, response })(async (c, input) => ...), naming only the parts it has, or as factory.defineHandler(async (c) => ...) when it has none.";

const tooLong = (node) => node.loc.end.line - node.loc.start.line + 1 > MAX_LINES;

const routes = routeRule(
  DESCRIPTION,
  (node, method, { protocol, report }) => {
    if (!METHODS.has(method)) return;
    const route = handlerOf(node);
    if (!route) report(node.arguments.at(-1) ?? node, SHAPE);
    if (!route || protocol) return;
    for (const part of [route.handler, route.respond]) {
      if (part === null) continue;
      if (!FUNCTION.has(part?.type)) report(part ?? route.call, "Write the handler inline as the last argument.");
      else if (tooLong(part))
        report(part, `Move the logic into db.ts or service.ts so the handler fits in ${MAX_LINES} lines.`);
    }
  },
  {
    app: true,
    extra: ({ report }, routers) => ({
      ExpressionStatement(node) {
        const call = node.expression;
        if (
          call.type === "CallExpression" &&
          CHAIN.has(property(call.callee)) &&
          call.callee.object.type === "Identifier" &&
          routers.has(call.callee.object.name)
        )
          report(node, "Build each router as one chain: factory.createApp().get(...).post(...).");
      },
    }),
  },
);

function enclosing(node) {
  const found = [];
  for (let current = node.parent; current; current = current.parent) found.push(current);
  return found;
}

const tools = honoRule(DESCRIPTION, ({ tools: isTools, report }) => {
  if (!isTools) return {};
  const long = [];
  const definitions = new Set();
  const collect = (node) => {
    if (tooLong(node)) long.push(node);
  };
  const define = (node) => {
    if (definesTool(node, node.parent)) definitions.add(node);
  };
  return {
    ArrowFunctionExpression: collect,
    FunctionExpression: collect,
    FunctionDeclaration: collect,
    CallExpression: define,
    ObjectExpression: define,
    "Program:exit"() {
      const defining = new Set([...definitions].flatMap(enclosing));
      for (const node of long)
        if (!defining.has(node) || enclosing(node).some((outer) => definitions.has(outer) && !collectsTools(outer)))
          report(
            node,
            `Move the logic into service.ts, or a schema into schema.ts, so this function fits in ${MAX_LINES} lines.`,
          );
    },
  };
});

const wrappers = honoRule(DESCRIPTION, ({ report }) => {
  const inRoutes = new Set();
  const used = [];
  return {
    CallExpression(node) {
      if (METHODS.has(property(node.callee)) || REJECTED.has(property(node.callee)))
        inRoutes.add(handlerOf(node)?.member);
    },
    MemberExpression(node) {
      if (property(node) === "defineHandler") used.push(node);
    },
    ObjectPattern(node) {
      used.push(...node.properties.filter((item) => keyName(item) === "defineHandler"));
    },
    "Program:exit"() {
      for (const node of used)
        if (!inRoutes.has(node))
          report(
            node,
            "Call factory.defineHandler as the last argument of the route itself, without a wrapper or an alias.",
          );
    },
  };
});

export default {
  meta: routes.meta,
  create: (context) => together(routes.create(context), tools.create(context), wrappers.create(context)),
};
