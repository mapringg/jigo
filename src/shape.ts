import type { Kind } from "./layout.ts";
import { layout } from "./layout.ts";

type Names = Record<string, string>;
/** The parts of a syntax node that the checks read. */
type Node = {
  type: string;
  name?: string;
  value?: string;
  exportKind?: string;
  loc?: { end: { line: number } };
  parent?: Node;
  callee?: Node;
  source?: Node | null;
  declaration?: Node | null;
  declarations?: Node[];
  specifiers?: Node[];
  id?: Node;
  local?: Node;
  exported?: Node;
};
type Found = { kind: Kind; names: Names };
type Context = {
  filename: string;
  cwd: string;
  report: (problem: { node: Node; message: string }) => void;
};
type Report = (node: Node, message: string) => void;
type Visitor = Record<string, (node: Node) => void>;
type On = (selectors: string[], visit: (node: Node) => void) => void;

const WORDS = "[a-z0-9]+(?:-[a-z0-9]+)*";
const pascal = (words: string) =>
  words
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
const camel = (words: string) => words.charAt(0) + pascal(words).slice(1);

/** Turns "data/{resource}/{name}-query.ts" into a RegExp. `*` is one part, `**` is any depth. */
export function pattern(template: string, names: Names = {}) {
  const seen = new Set<string>();
  const group = (name: string) => {
    if (name.includes(",")) {
      return `(?:${RegExp.escape(name).replaceAll(String.raw`\x2c`, "|")})`;
    }
    if (names[name] !== undefined) {
      return names[name];
    }
    if (seen.has(name)) {
      return String.raw`\k<${name}>`;
    }
    seen.add(name);
    return `(?<${name}>${WORDS})`;
  };
  const parts = template.split(/(?<part>\{[^}]+\}|\*\*|\*)/u).map((part) => {
    if (part.startsWith("{")) {
      return group(part.slice(1, -1));
    }
    return { "**": ".+", "*": "[^/]+" }[part] ?? RegExp.escape(part);
  });
  return new RegExp(`^${parts.join("")}$`, "u");
}

const places = layout.flatMap((kind) =>
  kind.files.map((file) => ({ kind, file, match: pattern(file) })),
);

/** The kind of file that lives at this path, with the names its path gives, such as { resource: "notes" }. */
export function kindOf(path: string) {
  const place = places.find(({ match }) => match.test(path));
  return (
    place && {
      kind: place.kind,
      names: { ...place.match.exec(path)?.groups } satisfies Names,
    }
  );
}

/** The first three folders, such as apps/api/src. */
const area = (path: string) => path.split("/").slice(0, 3).join("/");

export function strayMessage(path: string) {
  const near = places
    .map(({ file }) => ({ folder: area(file), file }))
    .filter(
      ({ folder, file }) =>
        file.length > folder.length && pattern(folder).test(area(path)),
    )
    .map(({ folder, file }) => file.slice(folder.length + 1));
  const options =
    near.length > 0
      ? ` In ${area(path)} a file is one of: ${near.join(", ")}.`
      : "";
  return `The layout has no place for ${path}. Move or rename it, or delete it.${options}`;
}

/** Fills in "use{Name}Mutation" with the names of the path. */
const named = (template: string, names: Names) =>
  template.replaceAll(/\{(?<name>\w+)\}/gu, (_, name: string) => {
    const words = names[name.toLowerCase()] ?? name;
    return /^[A-Z]/u.test(name) ? pascal(words) : camel(words);
  });

function declared({ type, id, declarations = [] }: Node) {
  if (type === "VariableDeclaration") {
    return declarations.map((item) => item.id?.name ?? "a pattern");
  }
  return [`${type.startsWith("TS") ? "type " : ""}${id?.name ?? ""}`];
}

/** The names a statement exports: "createNote", "type Note" or "default". */
function exportsOf({ type, exportKind, declaration, specifiers = [] }: Node) {
  if (type === "ExportDefaultDeclaration") {
    return ["default"];
  }
  if (type === "ExportAllDeclaration") {
    return ["*"];
  }
  if (declaration) {
    return declared(declaration);
  }
  return specifiers.map((item) => {
    const isType = [exportKind, item.exportKind].includes("type");
    return `${isType ? "type " : ""}${item.exported?.name ?? "default"}`;
  });
}

/** Reports the second call in one function to anything imported from `files`. */
function checkCalls(on: On, files: RegExp, report: Report) {
  const names = new Set<string | undefined>();
  const called = new Set<Node | undefined>();
  on(["ImportDeclaration"], ({ source, specifiers = [] }) => {
    if (files.test(source?.value ?? "")) {
      for (const item of specifiers) {
        names.add(item.local?.name);
      }
    }
  });
  on(["CallExpression"], (node) => {
    if (node.callee?.name === undefined || !names.has(node.callee.name)) {
      return;
    }
    let around = node.parent;
    while (around && !/Function|Program/u.test(around.type)) {
      around = around.parent;
    }
    if (called.has(around)) {
      report(
        node,
        "This is the second database call here. Move them together into #/services/<resource>.ts.",
      );
    }
    called.add(around);
  });
}

const EXPORTS = [
  "ExportNamedDeclaration",
  "ExportDefaultDeclaration",
  "ExportAllDeclaration",
];

function checkImports(on: On, { kind, names }: Found, report: Report) {
  const { is, imports } = kind;
  if (!imports) {
    return;
  }
  const allowed = imports.map((item) => pattern(item, names));
  on(["ImportDeclaration", "ImportExpression", ...EXPORTS], (node) => {
    const from = node.source?.value;
    if (from !== undefined && !allowed.some((item) => item.test(from))) {
      report(
        node,
        `${is} does not import ${from}. It may import: ${imports.join(", ")}.`,
      );
    }
  });
}

function checkExports(on: On, { kind, names }: Found, report: Report) {
  const { is, exports } = kind;
  if (!exports) {
    return;
  }
  const wanted = exports.map((item) => named(item, names));
  const allowed = wanted.map(
    (item) => new RegExp(`^${item.replaceAll("*", String.raw`\w*`)}$`, "u"),
  );
  on(EXPORTS, (node) => {
    for (const name of exportsOf(node)) {
      if (!allowed.some((item) => item.test(name))) {
        report(
          node,
          `${is} does not export ${name}. It exports only: ${wanted.join(", ")}. Rename it, stop exporting it, or move it to the file its name fits.`,
        );
      }
    }
  });
}

function checkSyntax(on: On, { never = {}, needs = {} }: Kind, report: Report) {
  for (const [selector, message] of Object.entries(never)) {
    on([selector], (node) => report(node, message));
  }
  const missing = new Map(Object.entries(needs));
  for (const selector of missing.keys()) {
    on([selector], () => void missing.delete(selector));
  }
  on(["Program:exit"], (node) => {
    for (const message of missing.values()) {
      report(node, message);
    }
  });
}

function checkLines(on: On, { is, maxLines = Infinity }: Kind, report: Report) {
  on(["Program"], (node) => {
    const lines = node.loc?.end.line ?? 0;
    if (lines > maxLines) {
      report(
        node,
        `${is} has at most ${maxLines} lines. This one has ${lines}: move a part to its own file.`,
      );
    }
  });
}

function visitorFor(found: Found, report: Report) {
  const visitor: Visitor = {};
  const on: On = (selectors, visit) => {
    for (const selector of selectors) {
      const before = visitor[selector];
      visitor[selector] = (node) => {
        before?.(node);
        visit(node);
      };
    }
  };
  const { kind } = found;
  checkSyntax(on, kind, report);
  checkImports(on, found, report);
  checkExports(on, found, report);
  checkLines(on, kind, report);
  if (kind.onceEach !== undefined) {
    checkCalls(on, pattern(kind.onceEach), report);
  }
  return visitor;
}

const shape = {
  meta: { type: "problem", schema: [] },
  create({ filename, cwd, report }: Context): Visitor {
    const path = filename.slice(cwd.length + 1);
    const found = kindOf(path);
    if (found) {
      return visitorFor(found, (node, message) => {
        report({ node, message });
      });
    }
    return {
      Program: (node) => {
        report({ node, message: strayMessage(path) });
      },
    };
  },
};

const plugin = { meta: { name: "jigo" }, rules: { shape } };

export default plugin;
