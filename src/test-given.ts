import type { Node } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";

type Plain = boolean | "off" | "null";
export type Known = Plain | Map<string, Plain>;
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

const OFF = /^(?:false|0|""|'')$/u;

function plainOf(node: Node | undefined): Plain | undefined {
  if (text(node, "name") === "undefined") {
    return false;
  }
  if (text(node, "raw") === "null") {
    return "null";
  }
  return OFF.test(text(node, "raw")) ? "off" : undefined;
}

const isMissing = (known: Known | undefined) =>
  known === false || known === "null";

const isOn = (known: Known) => !isMissing(known) && known !== "off";

export const isLeftKept = (node: Node, left: Known) =>
  text(node, "operator").startsWith("||") ? isOn(left) : !isMissing(left);

function fieldsOf(
  node: Node,
  valueIn: (part: Node | undefined) => Known | undefined,
): Known {
  const fields = new Map<string, Plain>();
  for (const each of list(node, "properties")) {
    const isSpread = each.type === "SpreadElement";
    const value = valueIn(child(each, isSpread ? "argument" : "value")) ?? true;
    if (isSpread ? value === true : keyOf(each) === "") {
      return true;
    }
    if (!isSpread) {
      fields.set(keyOf(each), value instanceof Map ? true : value);
    }
    for (const [key, inside] of isSpread && value instanceof Map ? value : []) {
      fields.set(key, inside);
    }
  }
  return fields;
}

function fieldIn(object: Known | undefined, name: string) {
  if (isMissing(object)) {
    return false;
  }
  return object instanceof Map ? (object.get(name) ?? false) : object;
}

const madeFrom = (object: Known | undefined) =>
  object === undefined || isMissing(object) ? undefined : true;

export function valueOf(
  wrapped: Node | undefined,
  given: Given,
): Known | undefined {
  const node = bare(wrapped);
  const plain = plainOf(node);
  if (plain !== undefined) {
    return plain;
  }
  if (node?.type === "Identifier") {
    return given.get(text(node, "name"));
  }
  if (node?.type === "ObjectExpression") {
    return fieldsOf(node, (part) => valueOf(part, given));
  }
  if (node?.type === "LogicalExpression" && node.operator !== "&&") {
    const left = valueOf(child(node, "left"), given);
    return left === undefined || isLeftKept(node, left)
      ? left
      : valueOf(child(node, "right"), given);
  }
  const callee = bare(child(node, "callee"));
  const member = callee ?? node;
  if (member?.type !== "MemberExpression" || member.computed === true) {
    return undefined;
  }
  const object = valueOf(child(member, "object"), given);
  if (callee) {
    return madeFrom(object);
  }
  return fieldIn(object, text(child(node, "property"), "name"));
}

export const argumentOf = (node: Node | undefined, given: Given): Known =>
  valueOf(node, given) ?? true;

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
          const rest =
            known instanceof Map
              ? new Map([...known].filter(([key]) => !named.has(key)))
              : known;
          return bind(child(each, "argument"), rest);
        }
        const isKnown = known instanceof Map && keyOf(each) !== "";
        return bind(
          child(each, "value"),
          isKnown ? (known.get(keyOf(each)) ?? false) : known !== false,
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
    return known === undefined ? undefined : isOn(known);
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
    return isOn(known);
  }
  const asked =
    isTypeof && text(right, "value") === "undefined" ? false : plainOf(right);
  if (!isMissing(asked) || !/^[!=]==?$/u.test(operator)) {
    return undefined;
  }
  const isSame = operator.length === 2 ? isMissing(known) : known === asked;
  return isSame !== operator.startsWith("!");
}
