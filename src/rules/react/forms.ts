import type { Report, Visitor } from "../helpers/repairs.ts";
import { child, text } from "../helpers/repairs.ts";

const BASE = /from "@base-ui\/react\/button"/u;
const MAY_SET_ANOTHER_TYPE =
  /<button\b|[\s{]type\s*[=:,?]|\{\s*\.\.\.(?!props\s*\})/u;
const IMPORTED_AS = [
  [
    "apps/*/src/components/ui/button.tsx",
    String.raw`#\/components\/ui\/button\.tsx`,
  ],
  [
    "packages/ui/src/components/button.tsx",
    String.raw`@repo\/ui\/(components\/)?button(\.tsx)?`,
  ],
] as const;
const places = await Promise.all(
  IMPORTED_AS.map(async ([place, from]) => {
    const files = await Array.fromAsync(new Bun.Glob(place).scan());
    return Promise.all(
      files.map(async (file) => {
        const words = await Bun.file(file).text();
        const isSafe = BASE.test(words) && !MAY_SET_ANOTHER_TYPE.test(words);
        return { file, from: isSafe ? from : "(?!)" };
      }),
    );
  }),
);
const typedButton = (app: string) => {
  const from = places
    .flat()
    .filter(
      ({ file }) =>
        file.startsWith("packages/") || file.startsWith(`apps/${app}/`),
    )
    .map((each) => each.from)
    .join("|");
  return `Program:has(ImportDeclaration[source.value=/^(${from || "(?!)"})$/] > ImportSpecifier[local.name='Button']) JSXOpeningElement[name.name='Button']:not(:has(> JSXSpreadAttribute)) > JSXAttribute[name.name='type'][value.value='button']`;
};

const CHOOSE = "Write x ? <A /> : null instead of x && <A />.";

export const formHabits = (report: Report, app: string): Visitor => ({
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
  [typedButton(app)]: (node) =>
    report(
      node,
      'Delete type="button". The shared Button already sets it. Keep it where a part around the Button passes another type.',
    ),
});
