import { isTestFile, rootName } from "./paths.mjs";

const WAITS = new Set(["AwaitExpression", "ReturnStatement", "ArrowFunctionExpression"]);

function readsUrl(node) {
  return (
    node?.type === "CallExpression" &&
    node.arguments.length === 0 &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.name === "url" &&
    /page$/i.test(rootName(node.callee.object) ?? "")
  );
}

function outermost(node) {
  let current = node;
  while (current.parent?.type === "ChainExpression") current = current.parent;
  return current;
}

export default {
  meta: {
    type: "problem",
    docs: { description: "Reading the URL once races the navigation; a waiting assertion retries until it lands." },
  },
  create(context) {
    if (!isTestFile(context.filename)) return {};
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === "Identifier" && callee.name === "expect" && readsUrl(node.arguments[0]))
          context.report({
            node,
            message: "Use await expect(page).toHaveURL(...) so the test waits for the navigation.",
          });
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.name === "toHaveURL" &&
          rootName(callee.object) === "expect" &&
          !WAITS.has(outermost(node).parent?.type)
        )
          context.report({ node, message: "Await expect(page).toHaveURL(...) so the test waits for the navigation." });
      },
    };
  },
};
