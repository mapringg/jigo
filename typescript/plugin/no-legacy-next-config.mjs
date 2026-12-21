import { nextRule } from "./next.mjs";

const key = (node) => (node.computed ? null : (node.key?.name ?? node.key?.value));

export default nextRule(
  "Configure cacheComponents at the top level, because Cache Components replaces the experimental caching flags.",
  (context, where) => {
    if (!/^next\.config\.[cm]?[jt]s$/.test(where.name)) return {};
    return {
      Property(node) {
        if (key(node) !== "experimental" || node.value.type !== "ObjectExpression") return;
        for (const option of node.value.properties)
          if (["ppr", "dynamicIO", "useCache"].includes(key(option)))
            context.report({
              node: option,
              message: "Remove the legacy experimental flag and configure cacheComponents at the top level.",
            });
      },
    };
  },
);
