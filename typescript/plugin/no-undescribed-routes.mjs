import { calls, METHODS, routeRule } from "./hono.mjs";

export default routeRule(
  "Describe every route's responses with describeRoute, because the OpenAPI spec and typed client are complete only then.",
  (node, method, { report }) => {
    if (METHODS.has(method) && !node.arguments.some((arg) => calls(arg, "describeRoute")))
      report(node.callee.property, "Add describeRoute with the response schemas from schema.ts to this route.");
  },
);
