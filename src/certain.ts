import path from "node:path";

import { hasOnlyFullZod, resolved } from "./project-files.ts";
import type { Node, Scope, Source, Variable } from "./repairs.ts";
import { child, text } from "./repairs.ts";

const KEEPS_FULL =
  /^(?:_default|and|array|brand|catch|catchall|check|coerce|default|describe|exclude|extend|extract|loose|merge|omit|or|partial|passthrough|pick|pipe|prefault|required|rest|safeExtend|strict|strip|transform|with|exactOptional|keyof|nonoptional|nullable|nullish|optional|readonly|endsWith|gt|gte|includes|int|length|lowercase|lt|lte|max|mime|min|multipleOf|negative|nonempty|nonnegative|nonpositive|normalize|overwrite|positive|refine|regex|size|startsWith|superRefine|toLowerCase|toUpperCase|trim|uppercase|any|base64|bigint|boolean|cidrv4|cuid2|custom|date|discriminatedUnion|email|enum|instanceof|intersection|ipv4|ipv6|iso|json|lazy|literal|looseObject|map|never|null|number|object|preprocess|record|set|strictObject|string|stringbool|symbol|templateLiteral|tuple|undefined|union|unknown|url|uuid|uuidv4|void)$/u;

export function variableOf(source: Source, node: Node | undefined) {
  const start = node?.range[0];
  const look = (scope: Scope | null): Variable | undefined => {
    if (!scope) {
      return undefined;
    }
    for (const variable of scope.set.values()) {
      const isHere = variable.references.some(
        ({ identifier }) => identifier.range[0] === start,
      );
      if (isHere) {
        return variable;
      }
    }
    return scope.childScopes.map((each) => look(each)).find(Boolean);
  };
  return look(source.scopeManager.globalScope);
}

export const importOf = (variable: Variable | undefined) => {
  const node = variable?.defs[0]?.node;
  return node?.type === "ImportSpecifier"
    ? {
        from: text(child(node.parent, "source"), "value"),
        name: text(child(node, "imported"), "name"),
      }
    : undefined;
};

export function isImported(
  source: Source,
  node: Node | undefined,
  name: string,
) {
  const found = importOf(variableOf(source, node));
  return found?.from === "zod" && found.name === name;
}

function isFullImport(file: string, found: ReturnType<typeof importOf>) {
  if (found?.from === "zod") {
    return found.name === "z";
  }
  const from = resolved(found?.from ?? "", path.dirname(file));
  return from !== undefined && hasOnlyFullZod(from);
}

const isConst = (made: Node | undefined) =>
  made?.type === "VariableDeclarator" &&
  made.parent?.kind === "const" &&
  child(made, "id")?.type === "Identifier";

export function isFullSchema(
  source: Source,
  file: string,
  node: Node | undefined,
): boolean {
  if (node?.type === "Identifier") {
    const variable = variableOf(source, node);
    const made = variable?.defs[0]?.node;
    return isConst(made)
      ? isFullSchema(source, file, child(made, "init"))
      : isFullImport(file, importOf(variable));
  }
  const callee = child(node, "callee");
  const part = callee ?? node;
  const before = child(part, "object");
  const name = text(child(part, "property"), "name");
  if (callee?.type === "Identifier") {
    return isImported(source, callee, "catch");
  }
  return callee
    ? KEEPS_FULL.test(name) && isFullSchema(source, file, before)
    : /^(?:coerce|iso)$/u.test(name) && isImported(source, before, "z");
}
