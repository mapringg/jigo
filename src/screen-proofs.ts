import type { Node, Scope, Source, Variable } from "./repairs.ts";
import { child, text } from "./repairs.ts";

const COMPARES = /^(?:[!=]==?|[<>]=?|in|instanceof)$/u;
const PLAIN_NAME = /^(?!textarea$)[a-z][a-z0-9]*$/u;

export function isPlainElement(element: Node | undefined) {
  const name =
    child(element, "openingElement", "name") ?? child(element, "name");
  return name?.type === "JSXIdentifier" && PLAIN_NAME.test(text(name, "name"));
}

export function variableOf(source: Source, node: Node): Variable | undefined {
  const look = (scope: Scope): Variable | undefined => {
    for (const variable of scope.set.values()) {
      if (variable.references.some(({ identifier }) => identifier === node)) {
        return variable;
      }
    }
    for (const inner of scope.childScopes) {
      const found = look(inner);
      if (found) {
        return found;
      }
    }
    return undefined;
  };
  const { globalScope } = source.scopeManager;
  return globalScope ? look(globalScope) : undefined;
}

export function isFromReact(
  source: Source,
  node: Node | undefined,
  name: string,
) {
  const place = node && variableOf(source, node)?.defs[0]?.node;
  return (
    text(child(place, "imported"), "name") === name &&
    text(child(place?.parent, "source"), "value") === "react"
  );
}

const isGlobal = (source: Source, node: Node | undefined) =>
  (source.scopeManager.globalScope?.through ?? []).some(
    ({ identifier }) => identifier === node,
  );

export function isBoolean(source: Source, node: Node | undefined): boolean {
  if (node?.type === "LogicalExpression") {
    return (
      node.operator !== "??" &&
      isBoolean(source, child(node, "left")) &&
      isBoolean(source, child(node, "right"))
    );
  }
  if (node?.type === "CallExpression") {
    const callee = child(node, "callee");
    return text(callee, "name") === "Boolean" && isGlobal(source, callee);
  }
  return node?.type === "UnaryExpression"
    ? node.operator === "!"
    : node?.type === "BinaryExpression" &&
        COMPARES.test(text(node, "operator"));
}
