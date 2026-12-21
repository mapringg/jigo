import { nextRule, promiseType, propsType } from "./next.mjs";

export default nextRule(
  "End promise prop names in Promise, because the suffix tells callers which props still need to resolve.",
  (context, where) => ({
    TSPropertySignature(node) {
      if (where.local.startsWith("src/app/") && ["params", "searchParams"].includes(node.key.name)) return;
      const name = node.key.name ?? node.key.value;
      if (
        !node.computed &&
        typeof name === "string" &&
        !name.endsWith("Promise") &&
        promiseType(node) &&
        propsType(node)
      )
        context.report({ node, message: `Rename the prop to ${name}Promise.` });
    },
  }),
);
