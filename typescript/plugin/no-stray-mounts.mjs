import { honoRule, property, stringValue } from "./hono.mjs";

const MOUNT = /^\/api\/[a-z]+(?:-[a-z]+)*$/;
const FEATURE_MOUNTS = {
  "#/features/oauth/": /^\/(?:\.well-known|mcp-oauth)?$/,
  "#/features/mcp/": /^\/mcp$/,
};

export default honoRule(
  "Mount every router at /api/<name>, because URLs then map straight to features.",
  ({ app, report }) => {
    if (!app) return {};
    const featureMounts = new Map();
    return {
      ImportDeclaration(node) {
        for (const [feature, mount] of Object.entries(FEATURE_MOUNTS))
          if (node.source.value.startsWith(feature))
            for (const specifier of node.specifiers) featureMounts.set(specifier.local.name, mount);
      },
      CallExpression(node) {
        if (property(node.callee) !== "route") return;
        const path = stringValue(node.arguments[0]);
        const mounted = node.arguments[1];
        const router = mounted?.type === "CallExpression" ? mounted.callee : mounted;
        const featureMount = router?.type === "Identifier" ? featureMounts.get(router.name) : undefined;
        if (path === null || !(MOUNT.test(path) || featureMount?.test(path)))
          report(node.arguments[0] ?? node, "Mount routers at /api/<plural-kebab>.");
      },
    };
  },
);
