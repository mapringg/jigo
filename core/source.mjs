import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

const WRAPPERS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "ParenthesizedExpression",
  "ChainExpression",
]);

export const FUNCTIONS = new Set(["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"]);
export const isInlineFunction = (node) =>
  node?.type === "FunctionExpression" || node?.type === "ArrowFunctionExpression";

export function answers(input) {
  let node = bare(input);
  if (isInlineFunction(node)) return true;
  while (node?.type === "CallExpression") {
    const callee = bare(node.callee);
    if (memberName(callee) === "defineHandler") return true;
    node = memberName(callee) === "respondWith" ? bare(callee.object) : callee;
  }
  return false;
}

export const BROKEN = "Fix the syntax error; jigo cannot read this file.";

export function requireParser() {
  require("oxc-parser");
}

export function parse(file, text) {
  const { parseSync } = require("oxc-parser");
  const { program, errors } = parseSync(file, text);
  return { program, broken: errors.some(({ severity }) => severity === "Error") };
}

export function walk(root, visit) {
  const { visitorKeys } = require("oxc-parser");
  const step = (node, ancestors) => {
    visit(node, ancestors);
    const inner = [...ancestors, node];
    if (!visitorKeys[node.type]) throw new Error(`oxc-parser cannot walk ${node.type}; upgrade it in jigo.`);
    for (const key of visitorKeys[node.type])
      for (const child of [node[key]].flat()) if (child?.type) step(child, inner);
  };
  step(root, []);
}

export function bare(node) {
  let current = node;
  while (current && WRAPPERS.has(current.type)) current = current.expression;
  return current;
}

export function textOf(node) {
  const value = bare(node);
  if (value?.type === "Literal" && typeof value.value === "string") return value.value;
  if (value?.type === "TemplateLiteral" && value.expressions.length === 0) return value.quasis[0].value.cooked;
  return null;
}

export function memberName(node) {
  if (node?.type !== "MemberExpression") return null;
  return node.computed ? textOf(node.property) : node.property.name;
}

export const keyOf = (property) => property.key?.name ?? property.key?.value ?? null;

export function lineAt(text, offset) {
  return text.slice(0, offset).split("\n").length;
}
