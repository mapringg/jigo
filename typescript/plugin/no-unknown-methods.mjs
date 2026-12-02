import { REJECTED, routeRule } from "./hono.mjs";

export default routeRule(
  "Routes use GET, POST, PATCH and DELETE only, so every API reads the same way.",
  (node, method, { report }) => {
    if (method === "put") report(node.callee.property, "Use PATCH /:id with a partial body instead of PUT.");
    else if (REJECTED.has(method)) report(node.callee.property, "Register each route with get, post, patch or delete.");
  },
);
