import { honoRule, property, stringValue } from "./hono.mjs";
import { isOauthArea, isOauthPart, readAddresses } from "./oauth.mjs";

const MOUNT = /^\/api\/[a-z]+(?:-[a-z]+)*$/;
const FEATURE_MOUNTS = {
  oauth: /^\/(?:\.well-known|mcp-oauth)?$/,
  mcp: /^\/mcp$/,
};
const FEATURE = /^#\/features\/([^/]+)\//;

function mountOf(where, feature) {
  if (isOauthPart(feature)) return isOauthArea(where, feature) ? /^\/$/ : undefined;
  return FEATURE_MOUNTS[feature];
}

function reportRepeats(where, mounts, report) {
  const owners = new Map();
  for (const { node, path, feature } of mounts.toSorted((a, b) => a.node.range[0] - b.node.range[0]))
    for (const address of new Set(readAddresses(where, feature).addresses)) {
      const full = path === "/" ? address : `${path}${address}`;
      const owner = owners.get(full) ?? feature;
      owners.set(full, owner);
      if (owner !== feature) report(node, `Keep ${full} in one area; ${owner} already has it.`);
    }
}

export default honoRule(
  "Mount every router at /api/<name>, because URLs then map straight to features.",
  ({ where, app, report }) => {
    if (!app) return {};
    const features = new Map();
    const mounts = [];
    return {
      ImportDeclaration(node) {
        const feature = FEATURE.exec(node.source.value)?.[1];
        if (feature) for (const specifier of node.specifiers) features.set(specifier.local.name, feature);
      },
      CallExpression(node) {
        if (property(node.callee) !== "route") return;
        const path = stringValue(node.arguments[0]);
        const mounted = node.arguments[1];
        const router = mounted?.type === "CallExpression" ? mounted.callee : mounted;
        const feature = router?.type === "Identifier" ? features.get(router.name) : undefined;
        const at = node.arguments[0] ?? node;
        const isFeatureMount = path !== null && mountOf(where, feature)?.test(path);
        if (isFeatureMount && (feature === "oauth" || isOauthPart(feature))) mounts.push({ node: at, path, feature });
        if (isFeatureMount || (path !== null && MOUNT.test(path))) return;
        report(
          at,
          isOauthPart(feature)
            ? "Mount this router at /api/<plural-kebab>, or at / when an oauth area is beside it and every path in it is a fixed OAuth address, such as /authorize."
            : "Mount routers at /api/<plural-kebab>.",
        );
      },
      "Program:exit"() {
        reportRepeats(where, mounts, report);
      },
    };
  },
);
