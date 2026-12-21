import { FUNCTION, METHODS, property, routeRule } from "./hono.mjs";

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

export default routeRule(
  "Chain small inline handlers on one router, because separate handlers and statements lose the route types the client reads.",
  (node, method, { protocol, report }) => {
    if (protocol || !METHODS.has(method)) return;
    const handler = node.arguments.at(-1);
    if (!FUNCTION.has(handler?.type)) report(handler ?? node, "Write the handler inline as the last argument.");
    else if (handler.loc.end.line - handler.loc.start.line + 1 > MAX_LINES)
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
