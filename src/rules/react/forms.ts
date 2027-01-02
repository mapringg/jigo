import type { Report, Visitor } from "../helpers/repairs.ts";
import { child, text } from "../helpers/repairs.ts";

const CHOOSE = "Write x ? <A /> : null instead of x && <A />.";

export const formHabits = (report: Report): Visitor => ({
  ":matches(JSXElement, JSXFragment) > JSXExpressionContainer > LogicalExpression[operator='&&']":
    (node) => report(node, CHOOSE),
  ":not(JSXExpressionContainer, LogicalExpression) > LogicalExpression[operator='&&'][right.type=/^JSX/], JSXAttribute > JSXExpressionContainer > LogicalExpression[operator='&&'][right.type=/^JSX/]":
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
    report(node, `Write ${text(child(node, "name"), "name")} without a value.`);
  },
  "JSXAttribute[name.name='aria-busy'] > JSXExpressionContainer > LogicalExpression[operator='||'][right.type='Identifier'][right.name='undefined']":
    (node) =>
      report(
        node,
        "Write aria-busy={x}, with an x that is true or false. False and undefined mean the same to a screen reader.",
      ),
  "JSXOpeningElement[name.name='Button']:not(:has(> JSXSpreadAttribute)) > JSXAttribute[name.name='type'][value.value='button']":
    (node) =>
      report(
        node,
        'Delete type="button". The shared Button already sets it. Keep it where a part around the Button passes another type.',
      ),
});
