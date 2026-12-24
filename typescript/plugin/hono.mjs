import { isOauthArea } from "./oauth.mjs";
import { locate } from "./paths.mjs";

export const METHODS = new Set(["get", "post", "patch", "delete"]);
export const REJECTED = new Set(["put", "head", "on", "all"]);
export const FUNCTION = new Set(["FunctionExpression", "ArrowFunctionExpression"]);

export function property(node) {
  return node?.type === "MemberExpression" && !node.computed ? node.property.name : null;
}

export function calls(node, name) {
  return node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name;
}

export function stringValue(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  return null;
}

function chainRoot(node) {
  let current = node;
  while (current?.type === "CallExpression" && current.callee.type === "MemberExpression") {
    if (property(current.callee) === "createApp") return true;
    current = current.callee.object;
  }
  return current?.type === "Identifier" ? current.name : false;
}

function isApp(node) {
  if (node?.type === "NewExpression") return node.callee.type === "Identifier" && node.callee.name === "Hono";
  return chainRoot(node) === true;
}

export function honoRule(description, build) {
  return {
    meta: { type: "problem", docs: { description } },
    create(context) {
      const where = locate(context.filename);
      if (where?.kind !== "hono") return {};
      return build({
        where,
        routes: /^src\/features\/[^/]+\/routes\.ts$/.test(where.local),
        tools: /^src\/features\/[^/]+\/tools\.ts$/.test(where.local),
        app: where.local === "src/app.ts",
        protocol: isOauthArea(where),
        report: (node, message) => context.report({ node, message }),
      });
    },
  };
}

export function routeRule(description, check, { extra = () => ({}), app = false } = {}) {
  return honoRule(description, (scope) => {
    if (!scope.routes && !(app && scope.app)) return {};
    const routers = new Set();
    const isRouter = (object) => {
      const root = chainRoot(object);
      return root === true || routers.has(root);
    };
    return {
      ...extra(scope, routers),
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && isApp(node.init)) routers.add(node.id.name);
      },
      CallExpression(node) {
        const method = property(node.callee);
        if (scope.routes && (METHODS.has(method) || REJECTED.has(method)) && isRouter(node.callee.object))
          check(node, method, scope);
      },
    };
  });
}
