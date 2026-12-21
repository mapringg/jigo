import { honoRule, property, stringValue } from "./hono.mjs";

const OPENAPI = new Set(["openAPIRouteHandler", "openAPISpecs", "generateSpecs", "Scalar"]);

function isDevelopmentTest(test) {
  if (test?.type !== "BinaryExpression" || !["===", "!=="].includes(test.operator)) return null;
  const sides = [test.left, test.right];
  const env = sides.some((side) => property(side) === "NODE_ENV");
  const value = sides.some((side) => stringValue(side) === "development");
  return env && value ? test.operator : null;
}

function inDevelopmentBranch(node) {
  for (let child = node, current = node.parent; current; child = current, current = current.parent) {
    if (current.type === "IfStatement" || current.type === "ConditionalExpression") {
      const operator = isDevelopmentTest(current.test);
      if (operator === "===" && child === current.consequent) return true;
      if (operator === "!==" && child === current.alternate) return true;
    }
    if (
      current.type === "LogicalExpression" &&
      current.operator === "&&" &&
      child === current.right &&
      isDevelopmentTest(current.left) === "==="
    )
      return true;
  }
  return false;
}

export default honoRule(
  "Serve the OpenAPI spec and docs only in development, because a public spec maps every route for anyone.",
  ({ report }) => ({
    CallExpression(node) {
      if (node.callee.type === "Identifier" && OPENAPI.has(node.callee.name) && !inDevelopmentBranch(node))
        report(node, 'Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".');
    },
  }),
);
