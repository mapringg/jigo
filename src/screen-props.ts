import type { Edit, Node, Report, Source, Visitor } from "./repairs.ts";
import { child, isTaken, list, text } from "./repairs.ts";

const COMPONENT =
  ":matches(FunctionDeclaration[id.name=/^[A-Z]/], VariableDeclarator[id.name=/^[A-Z]/] > ArrowFunctionExpression)";

const WRITE_IT_THERE =
  "Write the type of the props in the function: function Name({ a, b }: { a: string; b?: number }) {}. A type that several files use keeps its name in lib/.";
const OPEN_THEM =
  "Open the props in the function's brackets: function Name({ a, b }: { a: string; b?: number }) {}. Keep one name only to pass them all on: <Part {...props} />.";

function removed(source: Source, { range: [start, end] }: Node): Edit {
  const [space = ""] = /^\s*/u.exec(source.text.slice(end)) ?? [];
  return [[start, end + space.length], ""];
}

function inlineType(source: Source, report: Report, component: Node) {
  const [props] = list(component, "params");
  const used = child(props, "typeAnnotation", "typeAnnotation");
  const name = text(child(used, "typeName"), "name");
  const alias = source.scopeManager.globalScope?.childScopes
    .flatMap((scope) => scope.set.get(name) ?? [])
    .find(({ defs }) => defs[0]?.node.type === "TSTypeAliasDeclaration");
  const declaration = alias?.defs[0]?.node;
  if (
    used?.type !== "TSTypeReference" ||
    declaration?.parent?.type !== "Program" ||
    alias?.references.length !== 1
  ) {
    return;
  }
  const type = child(declaration, "typeAnnotation");
  const wanted = list(child(declaration, "typeParameters"), "params").map(
    (item) => text(child(item, "name"), "name"),
  );
  const given = list(child(used, "typeArguments"), "params").map((item) =>
    source.getText(item),
  );
  const isPlain = wanted.join(",") === given.join(",") && type !== undefined;
  report(
    used,
    WRITE_IT_THERE,
    isPlain
      ? [[used.range, source.getText(type)], removed(source, declaration)]
      : [],
  );
}

type Uses = { members: Node[]; opened: Node[] };

function usesOf(places: Node[]): Uses | undefined {
  const uses: Uses = { members: [], opened: [] };
  for (const place of places) {
    const { parent } = place;
    if (
      parent?.type === "MemberExpression" &&
      parent.object === place &&
      parent.computed === false
    ) {
      uses.members.push(parent);
    } else if (
      parent?.type === "VariableDeclarator" &&
      child(parent, "id")?.type === "ObjectPattern"
    ) {
      uses.opened.push(parent);
    } else {
      return undefined;
    }
  }
  return uses;
}

function signature(
  source: Source,
  component: Node,
  { members, opened, type }: Uses & { type: string },
) {
  const [first] = list(child(component, "body"), "body");
  const [only] = opened;
  if (only && opened.length === 1 && members.length === 0) {
    const pattern = child(only, "id");
    const isFirst =
      only.parent === first && list(first, "declarations").length === 1;
    return pattern && first && isFirst
      ? { names: source.getText(pattern), edits: [removed(source, first)] }
      : undefined;
  }
  const names = [
    ...new Set(members.map((node) => text(child(node, "property"), "name"))),
  ];
  if (opened.length > 0 || names.some((name) => isTaken(source, name))) {
    return undefined;
  }
  const edits = members.map((node): Edit => [
    node.range,
    text(child(node, "property"), "name"),
  ]);
  return type === "TSTypeLiteral" && names.length > 0
    ? { names: `{ ${names.join(", ")} }`, edits }
    : undefined;
}

function openProps(source: Source, report: Report, component: Node) {
  const [props] = list(component, "params");
  const annotation = child(props, "typeAnnotation");
  if (props?.type !== "Identifier" || !annotation) {
    return;
  }
  const variable = source
    .getDeclaredVariables(component)
    .find(({ name }) => name === props.name);
  const uses = usesOf(
    (variable?.references ?? []).map(({ identifier }) => identifier),
  );
  if (!uses) {
    return;
  }
  const type = child(annotation, "typeAnnotation")?.type ?? "";
  const found = signature(source, component, { ...uses, type });
  report(
    props,
    OPEN_THEM,
    found
      ? [[[props.range[0], annotation.range[0]], found.names], ...found.edits]
      : [],
  );
}

export const propsHabits = (
  source: Source,
  report: Report,
  isScreen: boolean,
): Visitor => ({
  [COMPONENT]: (component) => {
    inlineType(source, report, component);
    openProps(source, report, component);
  },
  "TSPropertySignature[readonly=true]": (node) => {
    if (!isScreen) {
      return;
    }
    const [start] = node.range;
    const { length } = /^readonly\s+/u.exec(source.getText(node))?.[0] ?? "";
    report(
      node,
      "Delete readonly. React already treats props as fixed, so no type in a screen names it.",
      [[[start, start + length], ""]],
    );
  },
});
