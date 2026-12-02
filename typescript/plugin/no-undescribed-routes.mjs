import { calls, METHODS, routeRule } from "./hono.mjs";

export default routeRule(
  "Every route documents its responses, so the OpenAPI spec and client stay complete.",
  (node, method, { report }) => {
    if (METHODS.has(method) && !node.arguments.some((arg) => calls(arg, "describeRoute")))
      report(node.callee.property, "Add describeRoute with the response schemas from schema.ts to this route.");
  },
);
