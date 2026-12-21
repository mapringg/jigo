import { REJECTED, routeRule } from "./hono.mjs";

export default routeRule(
  "Use only GET, POST, PATCH and DELETE, because one set of methods makes every API read the same way.",
  (node, method, { report }) => {
    if (method === "put") report(node.callee.property, "Use PATCH /:id with a partial body instead of PUT.");
    else if (REJECTED.has(method)) report(node.callee.property, "Register each route with get, post, patch or delete.");
  },
);
