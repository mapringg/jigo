import { calls, handlerOf, METHODS, routeRule } from "./hono.mjs";

export default routeRule(
  "Put bodyLimit on every upload route, because one unlimited request can exhaust the server.",
  (node, method, { report }) => {
    const route = METHODS.has(method) ? handlerOf(node) : null;
    if (route?.option("form") && !route.middleware.some((item) => calls(item, "bodyLimit")))
      report(
        node.callee.property,
        "Add bodyLimit({ maxSize }) before the handler: factory.defineHandler({ form })(bodyLimit({ maxSize }), async (c, { form }) => ...).",
      );
  },
);
