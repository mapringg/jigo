import { importedName, inside, locate, moduleVisitors } from "./paths.mjs";

const INPUTS = new Set(["TextField", "TextInput"]);

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Spread useForm's field(name) into an uncontrolled TextField, because a controlled input re-renders on every keystroke and drops characters.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (where?.kind !== "expo" || inside(where.local, "src/components/ui")) return {};
    return {
      ...moduleVisitors((source, node, specifiers) => {
        if (source !== "react-native" || node.importKind === "type") return;
        for (const specifier of specifiers)
          if (importedName(specifier) === "TextInput" && specifier.importKind !== "type")
            context.report({
              node: specifier,
              message: "Render TextField from #/components/ui with useForm's field(name).",
            });
      }),
      JSXOpeningElement(node) {
        if (node.name.type !== "JSXIdentifier" || !INPUTS.has(node.name.name)) return;
        for (const attribute of node.attributes)
          if (attribute.type === "JSXAttribute" && attribute.name.name === "value")
            context.report({
              node: attribute,
              message: "Spread useForm's field(name) into TextField; it takes defaultValue, never value.",
            });
      },
    };
  },
};
