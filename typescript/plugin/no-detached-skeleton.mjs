import { UI_APPS, locate } from "./paths.mjs";

const elementName = (node) =>
  node?.type === "JSXElement" && node.openingElement.name.type === "JSXIdentifier"
    ? node.openingElement.name.name
    : null;

export default {
  meta: {
    type: "problem",
    docs: { description: "A Section's skeleton lives beside the component it stands in for." },
  },
  create(context) {
    const where = locate(context.filename);
    if (!UI_APPS.has(where?.kind)) return {};
    const sources = new Map();
    const sections = [];
    return {
      ImportDeclaration(node) {
        for (const specifier of node.specifiers) sources.set(specifier.local.name, node.source.value);
      },
      JSXElement(node) {
        if (elementName(node) === "Section") sections.push(node);
      },
      "Program:exit"() {
        for (const section of sections) {
          const fallback = section.openingElement.attributes.find(
            (attribute) => attribute.type === "JSXAttribute" && attribute.name.name === "fallback",
          );
          const skeleton = elementName(fallback?.value?.expression);
          const child = section.children.map(elementName).find(Boolean);
          const from = sources.get(skeleton);
          const beside = sources.get(child);
          if (from && beside && from !== beside)
            context.report({
              node: fallback,
              message: `Export ${skeleton} from ${beside}, beside ${child}, and use it as this fallback.`,
            });
        }
      },
    };
  },
};
