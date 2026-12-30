import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list } from "./repairs.ts";
import { variableOf } from "./screen-proofs.ts";

const COMPONENT =
  ":matches(FunctionDeclaration[id.name=/^[A-Z]/], VariableDeclarator[id.name=/^[A-Z]/] > ArrowFunctionExpression)";

const WRITE_IT_THERE =
  "Write the type of the props in the function: function Name({ a, b }: { a: string; b?: number }) {}. A type that several files use keeps its name in lib/.";
const OPEN_THEM =
  "Open the props in the function's brackets: function Name({ a, b }: { a: string; b?: number }) {}. Keep one name only to pass them all on: <Part {...props} />.";

function aliasOf(source: Source, type: Node | undefined) {
  const name = child(type, "typeName");
  const variable = name && variableOf(source, name);
  const place = variable?.defs[0]?.node;
  return variable?.references.length === 1 &&
    place?.type === "TSTypeAliasDeclaration" &&
    place.parent?.type === "Program"
    ? place
    : undefined;
}

function membersOf(source: Source, type: Node | undefined): Node[] {
  if (type?.type === "TSIntersectionType") {
    return list(type, "types").flatMap((each) => membersOf(source, each));
  }
  const alias = aliasOf(source, type);
  return alias
    ? membersOf(source, child(alias, "typeAnnotation"))
    : list(type, "members");
}

function isOpened({ parent }: Node) {
  return (
    (parent?.type === "MemberExpression" && parent.computed === false) ||
    (parent?.type === "VariableDeclarator" &&
      child(parent, "id")?.type === "ObjectPattern")
  );
}

function openProps(source: Source, report: Report, component: Node) {
  const [props] = list(component, "params");
  if (props?.type !== "Identifier" || !child(props, "typeAnnotation")) {
    return;
  }
  const variable = source
    .getDeclaredVariables(component)
    .find(({ name }) => name === props.name);
  const uses = variable?.references ?? [];
  if (uses.every(({ identifier }) => isOpened(identifier))) {
    report(props, OPEN_THEM);
  }
}

function typeOfProps(source: Source, report: Report, component: Node) {
  const [props] = list(component, "params");
  const type = child(props, "typeAnnotation", "typeAnnotation");
  if (type && aliasOf(source, type)) {
    report(type, WRITE_IT_THERE);
  }
  for (const member of membersOf(source, type)) {
    if (member.type === "TSPropertySignature" && member.readonly === true) {
      const [start] = member.range;
      const { length } =
        /^readonly\s+/u.exec(source.getText(member))?.[0] ?? "";
      report(member, "Delete readonly. React already treats props as fixed.", [
        [[start, start + length], ""],
      ]);
    }
  }
}

export const propsHabits = (source: Source, report: Report): Visitor => ({
  [COMPONENT]: (component) => {
    openProps(source, report, component);
    typeOfProps(source, report, component);
  },
});
