import type { Node, Scope, Source, Variable } from "../helpers/repairs.ts";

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
