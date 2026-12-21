import { directiveList, enclosingFunction, cacheCall, nextRule } from "./next.mjs";

const cached = (body) => directiveList(body).some((value) => value === "use cache" || value.startsWith("use cache:"));

export default nextRule(
  "Await navigation gates outside the cached scope, because request timing inside a cached read leaks into the cache.",
  (context) => {
    const file = cached(context.sourceCode.ast.body);
    return {
      AwaitExpression(node) {
        const call = node.argument;
        if (call.type !== "CallExpression" || !["navigation", "prefetch"].includes(cacheCall(context, call))) return;
        for (let scope = enclosingFunction(node); ; scope = enclosingFunction(scope)) {
          if (scope ? cached(scope.body?.body) : file) {
            context.report({ node, message: "Await the navigation or prefetch gate outside the cached scope." });
            return;
          }
          if (!scope) return;
        }
      },
    };
  },
);
