import { functions, nextRule, promiseType, propsType } from "./next.mjs";
import { isTestFile } from "./paths.mjs";

const route = (name) => name === "params" || name === "searchParams";

function routeType(node) {
  const inner = promiseType(node)?.typeArguments?.params[0]?.typeName;
  return (inner?.name ?? inner?.right?.name)?.endsWith("Params");
}

export default nextRule(
  "Pass individual values from the route, because features that take route props depend on the route's shape.",
  (context, where) => {
    if (isTestFile(context.filename)) return {};
    const feature = /^src\/(?:features|components)\//.test(where.local);
    if (!feature && !where.local.startsWith("src/app/")) return {};
    const report = (node) =>
      context.report({ node, message: "Resolve the route parameters in the route and pass the individual values." });
    return {
      JSXAttribute(node) {
        const name = node.name.name;
        const value = node.value?.expression;
        if (route(name) && (feature || (value?.type === "Identifier" && value.name === name))) report(node);
      },
      TSPropertySignature(node) {
        if (
          feature &&
          propsType(node) &&
          ((!node.computed && route(node.key.name ?? node.key.value)) || routeType(node))
        )
          report(node);
      },
      ...functions((node) => {
        if (!feature) return;
        for (const param of node.params) {
          const arg = param.type === "AssignmentPattern" ? param.left : param;
          if (route(arg.name) || routeType(arg)) report(arg);
          if (arg.type === "ObjectPattern")
            for (const prop of arg.properties)
              if (!prop.computed && route(prop.key?.name ?? prop.key?.value)) report(prop);
        }
      }),
    };
  },
);
