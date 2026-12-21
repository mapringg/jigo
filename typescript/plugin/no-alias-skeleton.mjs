import { functions, nextRule } from "./next.mjs";

const literal = (attr) =>
  attr.type === "JSXAttribute" &&
  (!attr.value || attr.value.type === "Literal" || attr.value.expression?.type === "Literal");

export default nextRule(
  "Render the existing skeleton directly, because an alias component splits the loading layout across two places.",
  (context) =>
    functions((node) => {
      const name = node.id?.name ?? node.parent.id?.name;
      if (!name?.endsWith("Skeleton")) return;
      const body = node.body;
      const result =
        body.type === "BlockStatement" && body.body.length === 1 && body.body[0].type === "ReturnStatement"
          ? body.body[0].argument
          : body;
      if (
        result?.type !== "JSXElement" ||
        result.children.some((child) => child.type !== "JSXText" || child.value.trim())
      )
        return;
      const target = result.openingElement.name.name;
      if (target && target !== name && target.endsWith("Skeleton") && result.openingElement.attributes.every(literal))
        context.report({ node: result, message: `Render ${target} with these props directly at the call site.` });
    }),
);
