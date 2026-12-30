import type { Edit, Node, Report, Source, Visitor } from "./repairs.ts";
import {
  addImport,
  child,
  isTaken,
  list,
  programOf,
  rename,
  text,
} from "./repairs.ts";
import {
  isBoolean,
  isFromReact,
  isPlainElement,
  variableOf,
} from "./screen-proofs.ts";
import { isSafeButton } from "./shared-button.ts";

const CHOOSE = "Write x ? <A /> : null instead of x && <A />.";
const OPPOSITE: Record<string, string> = { "!==": "===", "!=": "==" };
const LOOSE = /^(?:Conditional|Assignment|ArrowFunction|Sequence|Yield)/u;

function repairedChoice(source: Source, node: Node) {
  const left = child(node, "left");
  const right = child(node, "right");
  const element = node.parent?.parent;
  const isInPlainElement =
    element?.type === "JSXFragment" || isPlainElement(element);
  if (
    !left ||
    !right ||
    LOOSE.test(right.type) ||
    !isInPlainElement ||
    !isBoolean(source, left)
  ) {
    return undefined;
  }
  const shown = source.getText(right);
  const negated = child(left, "argument");
  const [a, b] = [child(left, "left"), child(left, "right")];
  const opposite = OPPOSITE[text(left, "operator")];
  if (opposite !== undefined && a && b) {
    const from = source.text.slice(a.range[1], b.range[0]);
    const equal = from.replace(text(left, "operator"), opposite);
    const [start, end] = left.range;
    const test = `${source.text.slice(start, a.range[1])}${equal}${source.text.slice(b.range[0], end)}`;
    return `${test} ? null : ${shown}`;
  }
  if (left.type === "UnaryExpression" && left.operator === "!" && negated) {
    return LOOSE.test(negated.type) || negated.type === "UnaryExpression"
      ? undefined
      : `${source.getText(negated)} ? null : ${shown}`;
  }
  return LOOSE.test(left.type)
    ? undefined
    : `${source.getText(left)} ? ${shown} : null`;
}

function useNewContext(source: Source, report: Report, node: Node) {
  const [variable] = source.getDeclaredVariables(node);
  const isFree = !isTaken(source, "use") && text(child(node, "local"), "name");
  report(
    node,
    "Read a context with use(X) from react.",
    variable && isFree === "useContext"
      ? [[node.range, "use"], ...rename(variable, "use")]
      : [],
  );
}

function isMadeHere(source: Source, context: Node | undefined) {
  const place = context && variableOf(source, context)?.defs[0]?.node;
  return isFromReact(source, child(place, "init", "callee"), "createContext");
}

function giveContext(source: Source, report: Report, node: Node) {
  const names = [
    child(node, "name"),
    child(node.parent, "closingElement", "name"),
  ];
  report(
    node,
    "Give a context with <X value={...}>, without .Provider.",
    (isMadeHere(source, child(node, "name", "object")) ? names : [])
      .filter((name) => name !== undefined)
      .map((name): Edit => [name.range, text(child(name, "object"), "name")]),
  );
}

const nameOf = (node: Node) => text(child(node, "right"), "name");

function importTypes(source: Source, report: Report, names: Node[]) {
  const [first] = names;
  if (!first) {
    return;
  }
  const wanted = [...new Set(names.map((node) => nameOf(node)))];
  const isFree = !wanted.some((name) => isTaken(source, name));
  const edits = names.map((node): Edit => [node.range, nameOf(node)]);
  const added = addImport(programOf(first), {
    from: "react",
    names: wanted,
    kind: "type",
  });
  for (const node of names) {
    report(
      node,
      `Import the type by its name: import type { ${nameOf(node)} } from "react".`,
      isFree && node === first ? [...added, ...edits] : [],
    );
  }
}

const withoutSpace = (source: Source, { range: [start, end] }: Node): Edit => {
  const before = source.text.slice(0, start);
  return [[before.trimEnd().length, end], ""];
};

function isSharedButton(source: Source, app: string, name: Node | undefined) {
  const place = name && variableOf(source, name)?.defs[0]?.node;
  return (
    text(child(place, "imported"), "name") === "Button" &&
    isSafeButton(app, text(child(place?.parent, "source"), "value"))
  );
}

function mayGetAnotherType(node: Node | undefined): boolean {
  if (!node || node.type === "JSXElement") {
    return list(child(node, "openingElement"), "attributes").some(
      (item) =>
        item.type === "JSXSpreadAttribute" ||
        text(child(item, "name"), "name") === "type",
    );
  }
  return mayGetAnotherType(node.parent);
}

function plainButton(source: Source, report: Report, node: Node) {
  const element = node.parent?.parent;
  report(
    node,
    'Delete type="button". The shared Button already sets it.',
    mayGetAnotherType(element?.parent) ? [] : [withoutSpace(source, node)],
  );
}

function typesOfReact(source: Source, report: Report): Visitor {
  const names: Node[] = [];
  return {
    "TSQualifiedName[left.name='React']": (node) => names.push(node),
    "Program:exit": () => importTypes(source, report, names),
  };
}

export const formHabits = (
  source: Source,
  report: Report,
  app: string,
): Visitor => ({
  ":matches(JSXElement, JSXFragment) > JSXExpressionContainer > LogicalExpression[operator='&&']":
    (node) => {
      const repaired = repairedChoice(source, node);
      report(
        node,
        CHOOSE,
        repaired === undefined ? [] : [[node.range, repaired]],
      );
    },
  ":not(JSXExpressionContainer) > LogicalExpression[operator='&&'][right.type=/^JSX/], JSXAttribute > JSXExpressionContainer > LogicalExpression[operator='&&'][right.type=/^JSX/]":
    (node) => report(node, CHOOSE),
  "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name='useContext']":
    (node) => useNewContext(source, report, node),
  "JSXOpeningElement[name.type='JSXMemberExpression'][name.object.name=/Context$/][name.property.name='Provider']":
    (node) => giveContext(source, report, node),
  "ExpressionStatement[directive='use client']": (node) =>
    report(node, 'Delete "use client". It does nothing in our builds.', [
      [node.range, ""],
    ]),
  ...typesOfReact(source, report),
  "JSXAttribute[name.name=/^aria-(hidden|busy)$/][value.value='true']": (
    node,
  ) => {
    const name = text(child(node, "name"), "name");
    report(
      node,
      `Write ${name} without a value.`,
      isPlainElement(node.parent) ? [[node.range, name]] : [],
    );
  },
  "JSXAttribute[name.name='aria-busy'] > JSXExpressionContainer > LogicalExpression[operator='||'][right.type='Identifier'][right.name='undefined']":
    (node) => {
      const left = child(node, "left");
      report(
        node,
        "Write aria-busy={x}. False and undefined mean the same to a screen reader.",
        left &&
          isBoolean(source, left) &&
          isPlainElement(node.parent?.parent?.parent)
          ? [[node.range, source.getText(left)]]
          : [],
      );
    },
  "JSXOpeningElement:not(:has(> JSXSpreadAttribute)) > JSXAttribute[name.name='type'][value.value='button']":
    (node) => {
      if (isSharedButton(source, app, child(node.parent, "name"))) {
        plainButton(source, report, node);
      }
    },
});
