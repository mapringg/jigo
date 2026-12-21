import { calls, METHODS, routeRule, stringValue } from "./hono.mjs";

export default routeRule(
  "Put bodyLimit on every upload route, because one unlimited request can exhaust the server.",
  (node, method, { report }) => {
    if (
      METHODS.has(method) &&
      node.arguments.some((arg) => calls(arg, "v") && stringValue(arg.arguments[0]) === "form") &&
      !node.arguments.some((arg) => calls(arg, "bodyLimit"))
    )
      report(node.callee.property, 'Add bodyLimit({ maxSize }) before v("form", schema) to cap the upload size.');
  },
);
