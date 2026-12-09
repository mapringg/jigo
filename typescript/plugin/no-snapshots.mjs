import { isTestFile, rootName } from "./paths.mjs";

const SNAPSHOTS = new Set([
  "toMatchSnapshot",
  "toMatchInlineSnapshot",
  "toMatchFileSnapshot",
  "toMatchAriaSnapshot",
  "toThrowErrorMatchingSnapshot",
  "toThrowErrorMatchingInlineSnapshot",
]);

export default {
  meta: {
    type: "problem",
    docs: { description: "A snapshot passes whatever the code printed when it was taken, so it guards no behavior." },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          SNAPSHOTS.has(callee.property.name) &&
          rootName(callee.object) === "expect"
        )
          context.report({ node, message: "Assert the specific value, element or error the behavior produces." });
      },
    };
  },
};
