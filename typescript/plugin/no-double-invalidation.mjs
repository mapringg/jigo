import { directiveList, enclosingFunction, cacheCall, nextRule } from "./next.mjs";

export default nextRule(
  "Keep the tag invalidation and drop refresh(), because invalidating a tag already updates the affected data.",
  (context) => {
    const server = directiveList(context.sourceCode.ast.body).includes("use server");
    const calls = new Map();
    return {
      CallExpression(node) {
        const name = cacheCall(context, node);
        if (!["refresh", "updateTag", "revalidateTag"].includes(name)) return;
        const fn = enclosingFunction(node);
        if (!fn || (!(server && !enclosingFunction(fn)) && !directiveList(fn.body?.body).includes("use server")))
          return;
        const state = calls.get(fn) ?? {};
        if (name === "refresh") state.refresh = node;
        else state.tag = true;
        calls.set(fn, state);
      },
      "Program:exit"() {
        for (const { refresh, tag } of calls.values())
          if (refresh && tag)
            context.report({
              node: refresh,
              message: "Keep the tag invalidation and remove refresh() from this action.",
            });
      },
    };
  },
);
