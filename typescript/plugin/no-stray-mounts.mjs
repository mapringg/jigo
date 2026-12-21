import { honoRule, property, stringValue } from "./hono.mjs";

const MOUNT = /^\/api\/[a-z]+(?:-[a-z]+)*$/;
const OAUTH_MOUNT = /^\/(?:\.well-known|mcp-oauth)?$/;

export default honoRule(
  "Mount every router at /api/<name>, because URLs then map straight to features.",
  ({ app, report }) => {
    if (!app) return {};
    const oauthRouters = new Set();
    return {
      ImportDeclaration(node) {
        if (node.source.value.startsWith("#/features/oauth/"))
          for (const specifier of node.specifiers) oauthRouters.add(specifier.local.name);
      },
      CallExpression(node) {
        if (property(node.callee) !== "route") return;
        const path = stringValue(node.arguments[0]);
        const router = node.arguments[1];
        const oauth = router?.type === "Identifier" && oauthRouters.has(router.name);
        if (path === null || !(MOUNT.test(path) || (oauth && OAUTH_MOUNT.test(path))))
          report(node.arguments[0] ?? node, "Mount routers at /api/<plural-kebab>.");
      },
    };
  },
);
