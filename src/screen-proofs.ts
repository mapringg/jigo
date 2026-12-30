import type { Node, Scope, Source, Variable } from "./repairs.ts";
import { child, text } from "./repairs.ts";

const COMPARES = /^(?:[!=]==?|[<>]=?|in|instanceof)$/u;
const PLAIN_NAME = /^[a-z][a-z0-9]*$/u;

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

export function isBoolean(node: Node | undefined): boolean {
  if (node?.type === "LogicalExpression") {
    return (
      node.operator !== "??" &&
      isBoolean(child(node, "left")) &&
      isBoolean(child(node, "right"))
    );
  }
  return node?.type === "UnaryExpression"
    ? node.operator === "!"
    : node?.type === "BinaryExpression" &&
        COMPARES.test(text(node, "operator"));
}
