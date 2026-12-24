import { honoRule, property, stringValue } from "./hono.mjs";
import { addressesOf, isOauthPart, partProblem } from "./oauth.mjs";

const MOUNT = /^\/api\/[a-z]+(?:-[a-z]+)*$/;
const FEATURE_MOUNTS = new Map([
  ["oauth", /^\/(?:\.well-known|mcp-oauth)?$/],
  ["mcp", /^\/mcp$/],
]);
const FEATURE = /^#\/features\/([^/]+)\//;

function reportRepeats(where, mounts, report) {
  const owners = new Map();
  for (const { node, path, feature } of mounts.toSorted((a, b) => a.node.range[0] - b.node.range[0]))
    for (const address of addressesOf(where, feature)) {
      const full = path === "/" ? address : `${path}${address}`;
      const owner = owners.get(full) ?? feature;
      owners.set(full, owner);
      if (owner !== feature)
        report(
          node,
          `Keep ${full} in one area; ${owner} already has it, because one address is easier to find and change in one area.`,
        );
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
        const isPart = isOauthPart(feature);
        if (path !== null && MOUNT.test(path)) return;
        const problem = isPart ? partProblem(where, feature) : null;
        if (path !== null && (isPart ? problem === null : FEATURE_MOUNTS.get(feature)?.test(path))) {
          if (isPart || feature === "oauth") mounts.push({ node: at, path, feature });
          return;
        }
        report(
          at,
          problem ? `Mount routers at /api/<plural-kebab>; ${problem}.` : "Mount routers at /api/<plural-kebab>.",
        );
      },
      "Program:exit"() {
        reportRepeats(where, mounts, report);
      },
    };
  },
);
