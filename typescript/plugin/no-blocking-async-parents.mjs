import { directiveList, enclosingFunction, nextRule } from "./next.mjs";
import { isTestFile } from "./paths.mjs";

export default nextRule(
  "Move the await into a sibling or pass a promise to a leaf, because an async parent delays its children while it waits.",
  (context) => {
    if (isTestFile(context.filename) || directiveList(context.sourceCode.ast.body).includes("use client")) return {};
    return {
      JSXExpressionContainer(node) {
        if (node.parent.type === "JSXAttribute") return;
        const value = node.expression;
        if (
          !(value.type === "Identifier" && value.name === "children") &&
          !(value.type === "MemberExpression" && !value.computed && value.property.name === "children")
        )
          return;
        const fn = enclosingFunction(node);
        if (!fn?.async) return;
        const name = fn.id?.name ?? (fn.parent.type === "VariableDeclarator" ? fn.parent.id.name : null);
        if (!(/^[A-Z]/.test(name ?? "") || fn.parent.type === "ExportDefaultDeclaration")) return;
        context.report({
          node,
          message:
            "This async parent can delay its children. Move the await into a sibling or pass a promise to a leaf.",
        });
      },
    };
  },
);
