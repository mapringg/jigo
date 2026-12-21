import { stringValue } from "./hono.mjs";

const SET_COOKIE = /^set-cookie$/i;

export default {
  meta: {
    type: "problem",
    docs: { description: "headers.get('set-cookie') joins every cookie into one header, which browsers cannot split." },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed || callee.property.name !== "get") return;
        if (SET_COOKIE.test(stringValue(node.arguments[0]) ?? ""))
          context.report({ node, message: "Loop over headers.getSetCookie() and append each cookie." });
      },
    };
  },
};
