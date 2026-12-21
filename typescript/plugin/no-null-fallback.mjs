import { boundary, nextRule } from "./next.mjs";
import { isTestFile, stem } from "./paths.mjs";

function gate(child) {
  const tag = child.openingElement?.name.name;
  return tag && /Redirect|Gate(?:[A-Z]|$)|Session(?:Guard|Sync)$|Route(?:Chrome)?Flags$/.test(tag);
}

export default nextRule(
  "Render a skeleton in the fallback, because visible content needs a placeholder while it loads.",
  (context, { local, name }) => {
    if (
      isTestFile(context.filename) ||
      stem(name) === "ordered-reveal-slots" ||
      (local.startsWith("src/app/") && ["layout", "template"].includes(stem(name)))
    )
      return {};
    return {
      JSXElement(node) {
        if (!boundary(node)) return;
        const fallback = node.openingElement.attributes.find(
          (attr) =>
            attr.name?.name === "fallback" &&
            attr.value?.expression?.type === "Literal" &&
            attr.value.expression.value === null,
        );
        if (!fallback) return;
        const children = node.children.filter((child) => child.type !== "JSXText" || child.value.trim());
        if (children.length && children.every(gate)) return;
        context.report({ node: fallback, message: "Render a skeleton for the visible content in this fallback." });
      },
    };
  },
);
