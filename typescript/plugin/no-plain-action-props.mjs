import { propsType } from "./next.mjs";
import { UI_APPS, locate } from "./paths.mjs";

const ACTION = /^(?:action|formAction|[a-z]\w*Action)$/;

const actionName = (name) => `${name.replace(/^on([A-Z])/, (_, first) => first.toLowerCase())}Action`;

function returnsPromise(annotation) {
  const type = annotation?.typeAnnotation;
  if (type?.type !== "TSFunctionType") return false;
  const result = type.returnType?.typeAnnotation;
  return (
    result?.type === "TSTypeReference" && result.typeName.type === "Identifier" && result.typeName.name === "Promise"
  );
}

export default {
  meta: {
    type: "problem",
    docs: {
      description: "End async callback props in Action, because the suffix tells callers to run them in a transition.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (!UI_APPS.has(where?.kind) || !where.name.endsWith(".tsx")) return {};
    const actions = new Set();
    const report = (node, name) =>
      context.report({
        node,
        message: `Rename ${name} to ${actionName(name)}, so callers know it is async and run it in a transition.`,
      });
    return {
      ImportDeclaration(node) {
        if (/-actions(?:\.[cm]?[jt]sx?)?$/.test(node.source.value))
          for (const specifier of node.specifiers) actions.add(specifier.local.name);
      },
      TSPropertySignature(node) {
        const name = node.key.type === "Identifier" ? node.key.name : null;
        if (name && !ACTION.test(name) && returnsPromise(node.typeAnnotation) && propsType(node)) report(node, name);
      },
      JSXAttribute(node) {
        const name = node.name.type === "JSXIdentifier" ? node.name.name : null;
        const value = node.value?.type === "JSXExpressionContainer" ? node.value.expression : null;
        if (name && value?.type === "Identifier" && actions.has(value.name) && !ACTION.test(name)) report(node, name);
      },
    };
  },
};
