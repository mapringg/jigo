import { binding, nextRule } from "./next.mjs";

const auto = (node) => node?.type === "Literal" && node.value === "auto";

export default nextRule("Omit the prefetch setting, because links already prefetch automatically.", (context) => ({
  JSXAttribute(node) {
    if (node.name.name !== "prefetch" || !auto(node.value?.expression ?? node.value)) return;
    const tag = node.parent.name;
    const spec = tag.type === "JSXIdentifier" ? binding(context, tag) : null;
    if (tag.name === "Link" || spec?.parent?.source?.value === "next/link")
      context.report({ node, message: "Omit the prefetch prop to use automatic prefetching." });
  },
  ExportNamedDeclaration(node) {
    if (node.declaration?.kind !== "const") return;
    for (const item of node.declaration.declarations)
      if (item.id.name === "prefetch" && auto(item.init))
        context.report({ node: item, message: "Remove the prefetch export to use automatic prefetching." });
  },
}));
