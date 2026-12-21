import { locate, ownedPath } from "./paths.mjs";

const SLICES = new Set(["slice", "substring", "substr"]);
const OWNER = /(?:^|\/)src\/lib\/format\.ts$/;

const member = (node, name) =>
  node?.type === "MemberExpression" &&
  !node.computed &&
  node.property.type === "Identifier" &&
  node.property.name === name;

const isoString = (node) => node?.type === "CallExpression" && member(node.callee, "toISOString");

const literal = (node, value) => node?.type === "Literal" && node.value === value;

function takesFirst(node) {
  const parent = node.parent;
  if (parent?.type === "MemberExpression" && parent.object === node) {
    if (parent.computed) return literal(parent.property, 0);
    return parent.property.name === "at" && literal(parent.parent?.arguments?.[0], 0);
  }
  return parent?.type === "VariableDeclarator" && parent.id.type === "ArrayPattern" && Boolean(parent.id.elements[0]);
}

function utcDay(node) {
  const callee = node.callee;
  if (callee.type !== "MemberExpression" || callee.computed || !isoString(callee.object)) return false;
  const [first, second] = node.arguments;
  if (SLICES.has(callee.property.name)) return literal(first, 0) && literal(second, 10);
  return callee.property.name === "split" && literal(first, "T") && takesFirst(node);
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Derive the day through #/lib/format, because a day sliced from an ISO string is the UTC day, wrong near local midnight.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (where?.base ? where.local === ownedPath(where, "src/lib/format.ts") : OWNER.test(where?.rel ?? "")) return {};
    return {
      CallExpression(node) {
        if (utcDay(node))
          context.report({
            node,
            message: "Derive the day in the app's time zone through #/lib/format; toISOString() gives the UTC day.",
          });
      },
    };
  },
};
