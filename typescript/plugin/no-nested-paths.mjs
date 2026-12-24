import { METHODS, routeRule, stringValue } from "./hono.mjs";
import { OAUTH_PATH } from "./oauth.mjs";

const KEBAB = "[a-z]+(?:-[a-z]+)*";
const PATH = new RegExp(`^/(?:${KEBAB}|:id)?$`);
const SUB_PATH = new RegExp(`^/(?:${KEBAB}|:id(?:/${KEBAB})?)?$`);

export default routeRule(
  "Keep paths at /api/<name> with at most one sub-resource, because flat paths map straight to features.",
  (node, method, { protocol, report }) => {
    if (!METHODS.has(method)) return;
    const path = stringValue(node.arguments[0]);
    if (path === null) report(node.arguments[0] ?? node, "Write the route path as a string literal.");
    else if (
      !(method === "get" || method === "post" ? SUB_PATH : PATH).test(path) &&
      !(protocol && OAUTH_PATH.test(path))
    )
      report(node.arguments[0], "Use /, /:id, /<kebab-name> or GET and POST /:id/<kebab-name> as the path.");
  },
);
