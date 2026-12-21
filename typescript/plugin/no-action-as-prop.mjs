import { binding, directiveList, nextRule } from "./next.mjs";
import { stem } from "./paths.mjs";

export default nextRule(
  "Import the action directly in the client component, because passing actions as props gives server parents more to wire.",
  (context) => {
    if (directiveList(context.sourceCode.ast.body).includes("use client")) return {};
    return {
      JSXAttribute(node) {
        const value = node.value?.expression;
        if (value?.type !== "Identifier") return;
        const spec = binding(context, value);
        if (spec?.parent?.type === "ImportDeclaration" && stem(spec.parent.source.value).endsWith("-actions"))
          context.report({ node, message: "Import the action directly in the client component." });
      },
    };
  },
);
