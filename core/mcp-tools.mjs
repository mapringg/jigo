import { bare, keyOf, memberName, textOf, walk } from "./source.mjs";

const DEFINES = /^(?:define|register|create)\w*Tools?$/;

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

export const collectsTools = (node) => calledName(node).endsWith("Tools");

export function definesTool(node, parent) {
  if (node.type === "CallExpression") return DEFINES.test(calledName(node)) && node.arguments.length > 0;
  return node.type === "ObjectExpression" && calledName(parent) !== "tool" && describesTool(node);
}

export function definesTools(program) {
  let found = false;
  walk(program, (node, ancestors) => {
    found ||= definesTool(node, ancestors.at(-1));
  });
  return found;
}
