import type { Node } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";

export type Known = boolean | Set<string>;
export type Given = Map<string, Known>;
type Bound = { look: Node[]; names: Given };

const AROUND =
  /^(?:Chain|Parenthesized|TS(?:As|NonNull|Satisfies))Expression$/u;

export const bare = (node: Node | undefined): Node | undefined =>
  AROUND.test(node?.type ?? "") ? bare(child(node, "expression")) : node;

const keyOf = (property: Node) =>
  property.computed === true
    ? ""
    : text(child(property, "key"), "name") ||
      text(child(property, "key"), "value");

const isNothing = (node: Node | undefined) =>
  text(node, "name") === "undefined" || text(node, "raw") === "null";

export function valueOf(
  wrapped: Node | undefined,
  given: Given,
): Known | undefined {
  const node = bare(wrapped);
  if (isNothing(node)) {
    return false;
  }
  if (node?.type === "Identifier") {
    return given.get(text(node, "name"));
  }
  if (node?.type === "CallExpression") {
    const callee = bare(child(node, "callee"));
    const isGiven = valueOf(child(callee, "object"), given);
    return isGiven === undefined || isGiven === false ? undefined : true;
  }
  if (node?.type !== "MemberExpression" || node.computed === true) {
    return undefined;
  }
  const object = valueOf(child(node, "object"), given);
  return object instanceof Set
    ? object.has(text(child(node, "property"), "name"))
    : object;
}

export function argumentOf(wrapped: Node | undefined, given: Given): Known {
  const node = bare(wrapped);
  if (node?.type !== "ObjectExpression") {
    return valueOf(node, given) ?? true;
  }
  const keys = new Set<string>();
  for (const each of list(node, "properties")) {
    const inside =
      each.type === "SpreadElement"
        ? argumentOf(child(each, "argument"), given)
        : new Set([keyOf(each)]);
    if (inside === true || (keyOf(each) === "" && each.type === "Property")) {
      return true;
    }
    for (const key of inside === false ? [] : inside) {
      keys.add(key);
    }
  }
  return keys;
}

export function bind(pattern: Node | undefined, known: Known): Bound {
  const all = (parts: Bound[]): Bound => ({
    look: parts.flatMap(({ look }) => look),
    names: new Map(parts.flatMap(({ names }) => [...names])),
  });
  if (pattern?.type === "AssignmentPattern") {
    const right = child(pattern, "right");
    if (known !== false || !right) {
      return bind(child(pattern, "left"), known);
    }
    const inner = bind(child(pattern, "left"), argumentOf(right, new Map()));
    return { ...inner, look: [right, ...inner.look] };
  }
  if (pattern?.type === "ObjectPattern") {
    const properties = list(pattern, "properties");
    const named = new Set(properties.map((each) => keyOf(each)));
    return all(
      properties.map((each) => {
        if (each.type === "RestElement") {
          const rest = known instanceof Set ? known.difference(named) : known;
          return bind(child(each, "argument"), rest);
        }
        const isKnown = known instanceof Set && keyOf(each) !== "";
        return bind(
          child(each, "value"),
          isKnown ? known.has(keyOf(each)) : known !== false,
        );
      }),
    );
  }
  if (pattern?.type === "ArrayPattern") {
    return all(
      list(pattern, "elements").map((each) => bind(each, known !== false)),
    );
  }
  const name =
    pattern?.type === "RestElement" ? child(pattern, "argument") : pattern;
  return { look: [], names: new Map([[text(name, "name"), known]]) };
}

export function isTrue(
  wrapped: Node | undefined,
  given: Given,
): boolean | undefined {
  const test = bare(wrapped);
  if (test?.type === "UnaryExpression" && test.operator === "!") {
    const inner = isTrue(child(test, "argument"), given);
    return inner === undefined ? undefined : !inner;
  }
  if (test?.type !== "BinaryExpression") {
    const known = valueOf(test, given);
    return known === undefined ? undefined : known !== false;
  }
  const left = child(test, "left");
  const isTypeof = left?.type === "UnaryExpression";
  const known = valueOf(isTypeof ? child(left, "argument") : left, given);
  const right = child(test, "right");
  const operator = text(test, "operator");
  if (known === undefined) {
    return undefined;
  }
  if (operator === "instanceof") {
    return known !== false;
  }
  const isAsked = isTypeof
    ? text(right, "value") === "undefined"
    : isNothing(right);
  return isAsked && /^[!=]==?$/u.test(operator)
    ? (known !== false) === operator.startsWith("!")
    : undefined;
}
