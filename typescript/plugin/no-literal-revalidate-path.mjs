import { cacheCall, nextRule } from "./next.mjs";

export default nextRule(
  "Pass a shared route to revalidatePath, because a literal path drifts from the links it invalidates.",
  (context) => ({
    CallExpression(node) {
      const path = node.arguments[0];
      const value =
        path?.type === "Literal"
          ? path.value
          : path?.type === "TemplateLiteral" && !path.expressions.length
            ? path.quasis[0].value.cooked
            : null;
      if (typeof value === "string" && value.startsWith("/") && cacheCall(context, node) === "revalidatePath")
        context.report({ node, message: "Pass a shared route constant or route builder to revalidatePath." });
    },
  }),
);
