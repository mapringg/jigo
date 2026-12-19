import { directiveList, nextRule, runtimeImports } from "./next.mjs";

export default nextRule("The client owns action feedback.", (context) => {
  if (!directiveList(context.sourceCode.ast.body).includes("use server")) return {};
  return runtimeImports((source, node, specifiers) => {
    if (
      /^(?:sonner|react-hot-toast|react-toastify)(?:\/|$)/.test(source) ||
      /(?:^|\/)toast(?:\.[jt]sx?)?$/.test(source) ||
      specifiers.some((item) => item.imported?.name === "toast" && item.importKind !== "type")
    )
      context.report({ node, message: "Return the action result and show the toast in the client component." });
  });
});
