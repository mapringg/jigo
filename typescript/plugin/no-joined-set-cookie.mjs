import { stringValue } from "./hono.mjs";

const SET_COOKIE = /^set-cookie$/i;
const HEADERS = /headers$/i;

function receiverName(node) {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed) return node.property.name;
  return null;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Loop over getSetCookie(), because get('set-cookie') merges cookies into one header that browsers cannot split.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "get") return;
        if (!HEADERS.test(receiverName(callee.object) ?? "")) return;
        if (SET_COOKIE.test(stringValue(node.arguments[0]) ?? ""))
          context.report({ node, message: "Loop over headers.getSetCookie() and append each cookie." });
      },
    };
  },
};
