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
