import { boundary, directiveList, nextRule } from "./next.mjs";
import { isTestFile, stem } from "./paths.mjs";

export default nextRule(
  "Put loading boundaries in the route that renders the feature, because route-owned boundaries let features stream independently.",
  (context, { local, name }) => {
    const file = stem(name);
    if (
      !local.startsWith("src/features/") ||
      isTestFile(context.filename) ||
      /(?:^|-)(?:dialog|modal|ordered-reveal(?:-slots)?)$/.test(file) ||
      (!file.endsWith("-page") && directiveList(context.sourceCode.ast.body).includes("use client"))
    )
      return {};
    return {
      JSXElement(node) {
        if (!boundary(node)) return;
        for (let parent = node.parent; parent; parent = parent.parent)
          if (parent.type === "JSXElement" && parent.openingElement.name.name === "OrderedReveal") return;
        context.report({
          node: node.openingElement,
          message: "Move this loading boundary to the route that renders the feature.",
        });
      },
    };
  },
);
