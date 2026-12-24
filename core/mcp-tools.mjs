import { bare, keyOf, memberName, textOf, walk } from "./source.mjs";

const INPUTS = ["input", "inputSchema"];

function describesTool(node) {
  const values = new Map(node.properties.map((item) => [keyOf(item), item.value]));
  const isNamed = ["name", "kind"].some((key) => textOf(values.get(key)));
  return isNamed && values.has("description") && INPUTS.some((key) => values.has(key));
}

export function definesTools(program) {
  let found = false;
  walk(program, (node) => {
    if (node.type === "ObjectExpression") found ||= describesTool(node);
    else if (node.type === "CallExpression")
      found ||= memberName(bare(node.callee)) === "registerTool" && node.arguments.length > 2;
  });
  return found;
}
