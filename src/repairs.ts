export type Range = [number, number];
export type Node = {
  type: string;
  range: Range;
  parent?: Node;
  [key: string]: unknown;
};
type Reference = { identifier: Node };
export type Variable = {
  name: string;
  defs: { type: string; node: Node }[];
  references: Reference[];
};
export type Scope = {
  set: Map<string, Variable>;
  through: Reference[];
  upper: Scope | null;
  childScopes: Scope[];
};
export type Source = {
  text: string;
  getText: (node: Node) => string;
  getDeclaredVariables: (node: Node) => Variable[];
  scopeManager: { globalScope: Scope | null };
};
export type Fixer = {
  replaceTextRange: (range: Range, text: string) => unknown;
};
export type Fix = ((fixer: Fixer) => unknown) | null;
export type Edit = [Range, string];
export type Report = (node: Node, message: string, edits?: Edit[]) => void;
export type Visitor = Record<string, (node: Node) => void>;

export function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}

export function child(node: Node | undefined, ...path: string[]) {
  let found: unknown = node;
  for (const key of path) {
    found = isNode(found) ? found[key] : undefined;
  }
  return isNode(found) ? found : undefined;
}

export function list(node: Node | undefined, key: string) {
  const found: unknown = node?.[key];
  return Array.isArray(found) ? found.filter((item) => isNode(item)) : [];
}

export function text(node: Node | undefined, key: string) {
  const found: unknown = node?.[key];
  return typeof found === "string" ? found : "";
}

export function programOf(node: Node): Node {
  return node.parent ? programOf(node.parent) : node;
}

export function isTaken(source: Source, name: string) {
  const look = (scope: Scope | null): boolean =>
    scope !== null &&
    (scope.set.has(name) || scope.childScopes.some((each) => look(each)));
  const { globalScope } = source.scopeManager;
  return (
    look(globalScope) ||
    (globalScope?.through ?? []).some(
      ({ identifier }) => identifier.name === name,
    )
  );
}

export function rename(variable: Variable, to: string): Edit[] {
  const places = new Map(
    variable.references.map(({ identifier }) => [
      identifier.range[0],
      identifier,
    ]),
  );
  return [...places.values()].map((node) => {
    const { parent } = node;
    const isShort = parent?.type === "Property" && parent.shorthand === true;
    const [start] = node.range;
    const end = start + variable.name.length;
    const isExported =
      parent?.type === "ExportSpecifier" &&
      child(parent, "exported")?.range[0] === start;
    const words = isShort ? `${variable.name}: ${to}` : to;
    return [[start, end], isExported ? `${to} as ${variable.name}` : words];
  });
}

export function addImport(
  program: Node,
  { from, names, kind }: { from: string; names: string[]; kind: string },
): Edit[] {
  const imports = list(program, "body").filter(
    ({ type }) => type === "ImportDeclaration",
  );
  const same = imports.find(
    (item) =>
      child(item, "source")?.value === from &&
      item.importKind === kind &&
      list(item, "specifiers").at(-1)?.type === "ImportSpecifier",
  );
  const last = list(same, "specifiers").at(-1);
  if (last) {
    const [, end] = last.range;
    return [[[end, end], `, ${names.join(", ")}`]];
  }
  const [first] = imports.length > 0 ? imports : list(program, "body");
  const start = first?.range[0] ?? 0;
  const line = `import ${kind === "type" ? "type " : ""}{ ${names.join(", ")} } from "${from}";\n`;
  return [[[start, start], imports.length > 0 ? line : `${line}\n`]];
}

export function withoutImport(source: Source, node: Node): Edit {
  const { parent } = node;
  const all = list(parent, "specifiers");
  const [start, end] = node.range;
  if (parent && all.length === 1) {
    return [[parent.range[0], parent.range[1] + 1], ""];
  }
  const [comma = ""] = /^\s*,\s*/u.exec(source.text.slice(end)) ?? [];
  const [before = ""] = /,\s*$/u.exec(source.text.slice(0, start)) ?? [];
  return comma === ""
    ? [[start - before.length, end], ""]
    : [[start, end + comma.length], ""];
}
