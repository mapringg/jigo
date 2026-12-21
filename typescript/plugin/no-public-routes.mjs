import { honoRule, stringValue } from "./hono.mjs";
import { isTestSupport } from "./paths.mjs";

const OWNER = "src/middleware/public-routes.ts";

const isPathList = (node) =>
  node.elements.length > 0 && node.elements.every((element) => stringValue(element)?.startsWith("/"));

export default honoRule(
  "List unauthenticated routes in one public routes module, because one list makes every public endpoint easy to audit.",
  ({ where, report }) => {
    if (where.local === OWNER || isTestSupport(where.name)) return {};
    return {
      ArrayExpression(node) {
        if (isPathList(node))
          report(node, "List public routes in src/middleware/public-routes.ts and import them from there.");
      },
    };
  },
);
