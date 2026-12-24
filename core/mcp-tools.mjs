import { bare, keyOf, memberName, textOf, walk } from "./source.mjs";

const DEFINES = /^(?:define|register|create)\w*Tool$/;

function calledName(node) {
  if (node?.type !== "CallExpression") return "";
  const callee = bare(node.callee);
  return callee.name ?? memberName(callee) ?? "";
}

function describesTool(node) {
  const values = new Map(node.properties.map((item) => [keyOf(item), item.value]));
  const input = values.get("input") ?? values.get("inputSchema");
  const isNamed = values.has("name") || values.has("kind");
  return isNamed && values.has("description") && Boolean(input) && textOf(input) === null;
}

export function definesTools(program) {
  let found = false;
  walk(program, (node, ancestors) => {
    if (node.type === "CallExpression") found ||= DEFINES.test(calledName(node)) && node.arguments.length > 0;
    else if (node.type === "ObjectExpression") found ||= calledName(ancestors.at(-1)) !== "tool" && describesTool(node);
  });
  return found;
}
