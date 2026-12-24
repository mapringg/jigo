import { FUNCTION, METHODS, honoRule, property, routeRule } from "./hono.mjs";

const CHAIN = new Set([
  "get",
  "post",
  "patch",
  "delete",
  "put",
  "head",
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
  "Keep handlers small and inline on one chained router, because long ones hide logic and separate ones lose the route types the client reads.";

const tooLong = (node) => node.loc.end.line - node.loc.start.line + 1 > MAX_LINES;

const routes = routeRule(
  DESCRIPTION,
  (node, method, { protocol, report }) => {
    if (protocol || !METHODS.has(method)) return;
    const handler = node.arguments.at(-1);
    if (!FUNCTION.has(handler?.type)) report(handler ?? node, "Write the handler inline as the last argument.");
    else if (tooLong(handler))
      report(handler, `Move the logic into db.ts or service.ts so the handler fits in ${MAX_LINES} lines.`);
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

const INPUTS = new Set(["input", "inputSchema"]);
const DEFINES = /^(?:define|register|create)\w*Tool$/;

function definesTool(node) {
  if (node.type === "CallExpression") return DEFINES.test(node.callee.name ?? property(node.callee) ?? "");
  const names = node.properties.map((item) => item.key?.name ?? item.key?.value);
  return names.includes("description") && names.some((name) => INPUTS.has(name));
}

const tools = honoRule(DESCRIPTION, ({ tools: isTools, report }) => {
  if (!isTools) return {};
  const long = new Set();
  const defining = new Set();
  const collect = (node) => {
    if (tooLong(node)) long.add(node);
  };
  const mark = (node) => {
    if (!definesTool(node)) return;
    for (let current = node.parent; current; current = current.parent) defining.add(current);
  };
  return {
    ArrowFunctionExpression: collect,
    FunctionExpression: collect,
    FunctionDeclaration: collect,
    CallExpression: mark,
    ObjectExpression: mark,
    "Program:exit"() {
      for (const node of long)
        if (!defining.has(node))
          report(node, `Move the logic into service.ts so this function fits in ${MAX_LINES} lines.`);
    },
  };
});

export default {
  meta: routes.meta,
  create: (context) => ({ ...routes.create(context), ...tools.create(context) }),
};
