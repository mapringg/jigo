import type { Node, Scope, Source, Variable } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";

const COMPARES = /^(?:[!=]==?|[<>]=?|in|instanceof)$/u;
const PLAIN_NAME = /^[a-z][a-z0-9]*$/u;
const NOTHING_TO_SHOW = /^TS(?:Boolean|Undefined|Null)Keyword$/u;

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

const isAny = () => true;

export const isUsedOnce = ({ defs, references }: Variable) =>
  references.length === 1 && defs[0]?.node.parent?.type === "Program";

export function membersOf(
  source: Source,
  type: Node | undefined,
  isRead: (alias: Variable) => boolean = isAny,
): Node[] {
  if (type?.type === "TSTypeLiteral") {
    return list(type, "members");
  }
  if (type?.type === "TSIntersectionType") {
    return list(type, "types").flatMap((each) =>
      membersOf(source, each, isRead),
    );
  }
  const name = child(type, "typeName");
  const variable =
    type?.type === "TSTypeReference" && name
      ? variableOf(source, name)
      : undefined;
  const alias =
    variable && isRead(variable) ? variable.defs[0]?.node : undefined;
  return alias?.type === "TSTypeAliasDeclaration"
    ? membersOf(source, child(alias, "typeAnnotation"), isRead)
    : [];
}

function isBooleanType(type: Node | undefined): boolean {
  return type?.type === "TSUnionType"
    ? list(type, "types").every((each) => isBooleanType(each))
    : NOTHING_TO_SHOW.test(type?.type ?? "");
}

function isBooleanProp(source: Source, component: Node, name: string) {
  const [props] = list(component, "params");
  const property = list(props, "properties").find((item) => {
    const value = child(item, "value");
    return text(child(value, "left") ?? value, "name") === name;
  });
  const key = text(child(property, "key"), "name");
  const type = child(props, "typeAnnotation", "typeAnnotation");
  const member = membersOf(source, type).find(
    (item) =>
      item.type === "TSPropertySignature" &&
      text(child(item, "key"), "name") === key,
  );
  return (
    key !== "" &&
    isBooleanType(child(member, "typeAnnotation", "typeAnnotation"))
  );
}

function isBooleanVariable(
  source: Source,
  node: Node,
  isGiven: (value: Node | undefined) => boolean,
): boolean {
  const [definition, ...others] = variableOf(source, node)?.defs ?? [];
  const place = definition?.node;
  if (!definition || !place || others.length > 0) {
    return false;
  }
  if (definition.type === "Parameter") {
    return isBooleanProp(source, place, text(node, "name"));
  }
  const id = child(place, "id");
  const init = child(place, "init");
  if (place.type !== "VariableDeclarator" || place.parent?.kind !== "const") {
    return false;
  }
  if (id?.type === "Identifier") {
    return isGiven(init);
  }
  const isState =
    id?.type === "ArrayPattern" &&
    text(list(id, "elements")[0], "name") === text(node, "name") &&
    isFromReact(source, child(init, "callee"), "useState");
  return (
    isState &&
    !child(init, "typeArguments") &&
    isGiven(list(init, "arguments")[0])
  );
}

export function isBoolean(source: Source, node: Node | undefined): boolean {
  if (!node) {
    return false;
  }
  if (node.type === "Literal") {
    return typeof node.value === "boolean";
  }
  if (node.type === "UnaryExpression") {
    return node.operator === "!";
  }
  if (node.type === "BinaryExpression") {
    return COMPARES.test(text(node, "operator"));
  }
  if (node.type === "LogicalExpression") {
    return (
      node.operator !== "??" &&
      isBoolean(source, child(node, "left")) &&
      isBoolean(source, child(node, "right"))
    );
  }
  if (node.type === "CallExpression") {
    const callee = child(node, "callee");
    return (
      callee?.type === "Identifier" &&
      callee.name === "Boolean" &&
      (variableOf(source, callee)?.defs ?? []).length === 0
    );
  }
  return (
    node.type === "Identifier" &&
    isBooleanVariable(source, node, (value) => isBoolean(source, value))
  );
}
