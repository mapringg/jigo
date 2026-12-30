import type { Node, Range, Source, Visitor } from "./repairs.ts";
import { child, text } from "./repairs.ts";
import { isBoolean, isPlainElement, variableOf } from "./screen-proofs.ts";
import { isSafeButton } from "./shared-button.ts";

export type Repair = (
  node: Node,
  message: string,
  edit?: [Range, string],
) => void;

const CHOOSE = "Write x ? <A /> : null instead of x && <A />.";
const RAW_TEXT = /^(?:option|script|style|textarea|title)$/u;
const LOOSE = /^(?:Conditional|Assignment|ArrowFunction|Sequence|Yield)/u;

function repairedChoice(source: Source, node: Node) {
  const left = child(node, "left");
  const right = child(node, "right");
  const element = node.parent?.parent;
  const isInPlainElement =
    element?.type === "JSXFragment" ||
    (isPlainElement(element) &&
      !RAW_TEXT.test(text(child(element, "openingElement", "name"), "name")));
  if (
    !left ||
    !right ||
    LOOSE.test(right.type) ||
    !isInPlainElement ||
    !isBoolean(left)
  ) {
    return undefined;
  }
  return `${source.getText(left)} ? ${source.getText(right)} : null`;
}

function isSharedButton(source: Source, app: string, name: Node | undefined) {
  const place = name && variableOf(source, name)?.defs[0]?.node;
  return (
    text(child(place, "imported"), "name") === "Button" &&
    isSafeButton(app, text(child(place?.parent, "source"), "value"))
  );
}

export const formHabits = (
  source: Source,
  report: Repair,
  app: string,
): Visitor => ({
  ":matches(JSXElement, JSXFragment) > JSXExpressionContainer > LogicalExpression[operator='&&']":
    (node) => {
      const repaired = repairedChoice(source, node);
      report(
        node,
        CHOOSE,
        repaired === undefined ? undefined : [node.range, repaired],
      );
    },
  ":not(JSXExpressionContainer) > LogicalExpression[operator='&&'][right.type=/^JSX/], JSXAttribute > JSXExpressionContainer > LogicalExpression[operator='&&'][right.type=/^JSX/]":
    (node) => report(node, CHOOSE),
  "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name='useContext']":
    (node) => report(node, "Read a context with use(X) from react."),
  "JSXOpeningElement[name.type='JSXMemberExpression'][name.object.name=/Context$/][name.property.name='Provider']":
    (node) =>
      report(
        node,
        "Give a context with <X value={...}>, without .Provider. The name of X must start with a capital.",
      ),
  "ExpressionStatement[directive='use client']": (node) =>
    report(node, 'Delete "use client". It does nothing in our builds.'),
  "TSQualifiedName[left.name='React']": (node) => {
    const name = text(child(node, "right"), "name");
    report(
      node,
      `Import the type by its name: import type { ${name} } from "react".`,
    );
  },
  "JSXAttribute[name.name=/^aria-(hidden|busy)$/][value.value='true']": (
    node,
  ) => {
    const name = text(child(node, "name"), "name");
    report(
      node,
      `Write ${name} without a value.`,
      isPlainElement(node.parent) ? [node.range, name] : undefined,
    );
  },
  "JSXAttribute[name.name='aria-busy'] > JSXExpressionContainer > LogicalExpression[operator='||'][right.type='Identifier'][right.name='undefined']":
    (node) =>
      report(
        node,
        "Write aria-busy={x}, with an x that is true or false. False and undefined mean the same to a screen reader.",
      ),
  "JSXOpeningElement:not(:has(> JSXSpreadAttribute)) > JSXAttribute[name.name='type'][value.value='button']":
    (node) => {
      if (isSharedButton(source, app, child(node.parent, "name"))) {
        report(
          node,
          'Delete type="button". The shared Button already sets it. Keep it where a part around the Button passes another type.',
        );
      }
    },
});
