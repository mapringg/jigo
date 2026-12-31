export type Range = [number, number];
export type Node = {
  type: string;
  range: Range;
  parent?: Node;
  name?: string;
  value?: unknown;
  shorthand?: boolean;
  typeAnnotation?: Node | null;
  callee?: Node;
  object?: Node;
  property?: Node;
  expression?: Node;
  body?: Node;
  argument?: Node | null;
  arguments?: Node[];
  id?: Node;
  init?: Node | null;
  kind?: string;
  raw?: string;
  params?: Node[];
  elements?: (Node | null)[];
  properties?: Node[];
  key?: Node;
  expressions?: Node[];
  quasis?: { value?: { cooked?: string } }[];
  left?: Node;
  right?: Node;
  typeArguments?: Node | null;
};
export type Edit = [Range, string];
export type Source = {
  text: string;
  visitorKeys: Record<string, string[]>;
  getText: (node: Node) => string;
};

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}

export function childrenOf(node: Node, keys: Source["visitorKeys"]) {
  const values = new Map<string, unknown>(Object.entries(node));
  return (keys[node.type] ?? [])
    .flatMap((key): unknown => values.get(key))
    .filter((value) => isNode(value));
}

export function inside(node: Node, keys: Source["visitorKeys"]): Node[] {
  return childrenOf(node, keys).flatMap((child) => [
    child,
    ...inside(child, keys),
  ]);
}

export const runOf = ({ arguments: given = [] }: Node) =>
  given.findLast(({ type }) =>
    /^(?:Arrow)?Function(?:Expression)?$/u.test(type),
  );

export const contains = (outer: Node, inner: Node) =>
  outer.range[0] <= inner.range[0] && inner.range[1] <= outer.range[1];
