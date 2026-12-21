import { binding, nextRule } from "./next.mjs";
import { isTestFile, stem } from "./paths.mjs";

export default nextRule(
  "Move browser-only dynamic imports into separate client widgets, because ssr: false in a page stops the server rendering it.",
  (context, { local, name }) => {
    if (
      isTestFile(context.filename) ||
      !(local.startsWith("src/app/") || (local.startsWith("src/features/") && stem(name).endsWith("-page")))
    )
      return {};
    return {
      CallExpression(node) {
        const options = node.arguments[1];
        if (node.callee.type !== "Identifier" || options?.type !== "ObjectExpression") return;
        const disabled = options.properties.find(
          (prop) =>
            (prop.computed ? prop.key?.value : (prop.key?.name ?? prop.key?.value)) === "ssr" &&
            prop.value?.value === false,
        );
        if (!disabled) return;
        const spec = binding(context, node.callee);
        if (
          spec
            ? spec.type !== "ImportDefaultSpecifier" || spec.parent.source.value !== "next/dynamic"
            : node.callee.name !== "dynamic"
        )
          return;
        context.report({
          node: disabled,
          message:
            "Move the browser-only dynamic import into a separate client widget outside the route and page root.",
        });
      },
    };
  },
);
