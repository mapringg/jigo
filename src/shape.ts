import type { Kind } from "./layout.ts";
import { layout } from "./layout.ts";

type Names = Record<string, string>;
type Node = { type: string; [key: string]: unknown };
type Context = {
  filename: string;
  cwd: string;
  report: (problem: { node: unknown; message: string }) => void;
};
type Report = (node: unknown, message: string) => void;
type On = (selector: string, visit: (node: Node) => void) => void;
type Visitor = Record<string, (node: Node) => void>;

const WORDS = "[a-z0-9]+(?:-[a-z0-9]+)*";
const camel = (words: string) =>
  words.replaceAll(/-(\w)/gu, (_, letter: string) => letter.toUpperCase());
const pascal = (words: string) => camel(`-${words}`);

/** Turns "features/{feature}/{feature}-{name}.tsx" into a RegExp. `*` is one part, `**` is any depth. */
export function pattern(template: string, names: Names = {}) {
  const seen = new Set<string>();
  const source = template.replaceAll(
    /\{([\w.,/-]+)\}|\*\*|\*|[.+?^$()|[\]\\]/gu,
    (part, name: string | undefined) => {
      if (part === "**") return ".+";
      if (part === "*") return "[^/]+";
      if (name === undefined) return `\\${part}`;
      if (name.includes(","))
        return `(?:${name.replaceAll(".", "\\.").replaceAll(",", "|")})`;
      if (name in names) return names[name] ?? "";
      if (seen.has(name)) return `\\k<${name}>`;
      seen.add(name);
      return `(?<${name}>${WORDS})`;
    },
  );
  return new RegExp(`^${source}$`, "u");
}

const places = layout.flatMap((kind) =>
  kind.files.map((file) => ({ kind, file, match: pattern(file) })),
);

/** The kind of file that lives at this path, with the names its path gives, such as { feature: "notes" }. */
export function kindOf(path: string): { kind: Kind; names: Names } | undefined {
  for (const { kind, match } of places) {
    const found = match.exec(path);
    if (found) return { kind, names: { ...found.groups } };
  }
  return undefined;
}

/** The first three folders, such as apps/api/src. */
const area = (path: string) => path.split("/").slice(0, 3).join("/");

export function strayMessage(path: string) {
  const near = places
    .filter(
      ({ file }) =>
        file.split("/").length > 3 && pattern(area(file)).test(area(path)),
    )
    .map(({ file }) => file.slice(area(file).length + 1));
  const options =
    near.length > 0
      ? `In ${area(path)} a file is one of: ${near.join(", ")}.`
      : "";
  return `The layout has no place for ${path}. Move or rename it, or delete it. ${options}`.trim();
}

const named = (template: string, names: Names) =>
  template.replaceAll(/\{(\w+)\}/gu, (_, name: string) => {
    const words = names[name.charAt(0).toLowerCase() + name.slice(1)] ?? name;
    return /^[A-Z]/u.test(name) ? pascal(words) : camel(words);
  });

const nameOf = (node: unknown) =>
  (node as { name?: string } | null)?.name ?? "";

/** The names a statement exports: "createNote", "type Note" or "default". */
function exportsOf(node: Node) {
  if (node.type === "ExportDefaultDeclaration") return ["default"];
  if (node.type === "ExportAllDeclaration") return ["*"];
  const prefix = node["exportKind"] === "type" ? "type " : "";
  const declaration = node["declaration"] as Node | null;
  if (!declaration)
    return (node["specifiers"] as Node[]).map(
      (item) =>
        `${prefix || (item["exportKind"] === "type" ? "type " : "")}${nameOf(item["exported"])}`,
    );
  if (declaration.type === "VariableDeclaration")
    return (declaration["declarations"] as Node[]).map((item) =>
      nameOf(item["id"]),
    );
  return [
    `${declaration.type.startsWith("TS") ? "type " : ""}${nameOf(declaration["id"])}`,
  ];
}

/** Reports the second call in one function to anything imported from `files`. */
function onlyOneCall(on: On, files: RegExp, report: Report) {
  const names = new Set<string>();
  const called = new Set<unknown>();
  on("ImportDeclaration", (node) => {
    if (files.test((node["source"] as { value: string }).value))
      for (const item of node["specifiers"] as Node[])
        names.add(nameOf(item["local"]));
  });
  on("CallExpression", (node) => {
    if (!names.has(nameOf(node["callee"]))) return;
    let around = node["parent"] as Node;
    while (!/Function|Program/u.test(around.type))
      around = around["parent"] as Node;
    if (called.has(around))
      report(
        node,
        "This is the second database call here. Move them together into #/services/<resource>.ts.",
      );
    called.add(around);
  });
}

function visitorFor(kind: Kind, names: Names, report: Report): Visitor {
  const visitor: Visitor = {};
  const on: On = (selector, visit) => {
    const before = visitor[selector];
    visitor[selector] = before ? (node) => (before(node), visit(node)) : visit;
  };
  for (const [selector, message] of Object.entries(kind.never ?? {}))
    on(selector, (node) => report(node, message));

  const missing = new Map(Object.entries(kind.needs ?? {}));
  for (const selector of missing.keys())
    on(selector, () => missing.delete(selector));

  const { imports, exports } = kind;
  if (imports) {
    const allowed = imports.map((item) => pattern(item, names));
    const check = (node: Node) => {
      const from = (node["source"] as { value: string } | null)?.value;
      if (from !== undefined && !allowed.some((item) => item.test(from)))
        report(
          node,
          `${kind.is} does not import ${from}. It may import: ${imports.map((item) => named(item, {})).join(", ")}.`,
        );
    };
    for (const type of [
      "ImportDeclaration",
      "ExportNamedDeclaration",
      "ExportAllDeclaration",
      "ImportExpression",
    ])
      on(type, check);
  }
  if (exports) {
    const wanted = exports.map((item) => named(item, names));
    const allowed = wanted.map(
      (item) => new RegExp(`^${item.replaceAll("*", "\\w*")}$`, "u"),
    );
    const check = (node: Node) => {
      for (const name of exportsOf(node))
        if (!allowed.some((item) => item.test(name)))
          report(
            node,
            `${kind.is} does not export ${name}. It exports only: ${wanted.join(", ")}. Rename it, stop exporting it, or move it to the file its name fits.`,
          );
    };
    for (const type of [
      "ExportNamedDeclaration",
      "ExportDefaultDeclaration",
      "ExportAllDeclaration",
    ])
      on(type, check);
  }
  if (kind.onceEach) onlyOneCall(on, pattern(kind.onceEach), report);
  if (kind.maxLines) {
    const { maxLines } = kind;
    on("Program", (node) => {
      const { line } = (node["loc"] as { end: { line: number } }).end;
      if (line > maxLines)
        report(
          node,
          `${kind.is} has at most ${maxLines} lines. This one has ${line}: move a part to its own file.`,
        );
    });
  }
  on("Program:exit", (node) => {
    for (const message of missing.values()) report(node, message);
  });
  return visitor;
}

const shape = {
  meta: { type: "problem", schema: [] },
  create(context: Context): Visitor {
    const path = context.filename.slice(context.cwd.length + 1);
    const report = (node: unknown, message: string) =>
      context.report({ node, message });
    const found = kindOf(path);
    if (!found) return { Program: (node) => report(node, strayMessage(path)) };
    return visitorFor(found.kind, found.names, report);
  },
};

export default { meta: { name: "jigo" }, rules: { shape } };
