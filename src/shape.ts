import type { Kind } from "./layout.ts";
import type { Names } from "./places.ts";
import { camel, kindOf, pascal, pattern, strayMessage } from "./places.ts";

/** The parts of a syntax node that the checks read. */
type Node = {
  type: string;
  name?: string;
  value?: string;
  exportKind?: string;
  loc?: { end: { line: number } };
  parent?: Node;
  callee?: Node;
  arguments?: Node[];
  argument?: Node | null;
  body?: Node | Node[];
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

/** The names a file imports from `files`, filled in while the file is read. */
function importedFrom(on: On, template: string) {
  const files = pattern(template);
  const names = new Set<string | undefined>();
  on(["ImportDeclaration"], ({ source, specifiers = [] }) => {
    if (files.test(source?.value ?? "")) {
      for (const item of specifiers) {
        names.add(item.local?.name);
      }
    }
  });
  return names;
}

/** Reports a function that only hands its own input to anything imported from `files`. */
function checkPassedOn(on: On, { kind }: Found, report: Report) {
  if (kind.passesOn === undefined) {
    return;
  }
  const names = importedFrom(on, kind.passesOn);
  on(
    ["FunctionDeclaration > BlockStatement[body.length=1] > ReturnStatement"],
    ({ argument }) => {
      const isPlain = (argument?.arguments ?? []).every(({ type }) =>
        /^(?:Identifier|MemberExpression)$/u.test(type),
      );
      if (
        argument?.callee?.name !== undefined &&
        names.has(argument.callee.name) &&
        isPlain
      ) {
        report(
          argument,
          "This only passes the call on. Delete it, and let the route call the repository.",
        );
      }
    },
  );
}

/** Reports the second call in one function to anything imported from `files`. */
function checkCalls(on: On, { kind }: Found, report: Report) {
  if (kind.onceEach === undefined) {
    return;
  }
  const names = importedFrom(on, kind.onceEach);
  const called = new Set<Node | undefined>();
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

function checkSyntax(on: On, { kind }: Found, report: Report) {
  const { never = {}, needs = {} } = kind;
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

function checkLines(on: On, { kind }: Found, report: Report) {
  const { is, maxLines = Infinity } = kind;
  on(["Program"], (node) => {
    const last = [node.body ?? []].flat().at(-1);
    const lines = last?.loc?.end.line ?? 0;
    if (lines > maxLines) {
      report(
        node,
        `${is} has at most ${maxLines} lines. This one has ${lines}: move a part to its own file.`,
      );
    }
  });
}

const CHECKS = [
  checkSyntax,
  checkImports,
  checkExports,
  checkLines,
  checkCalls,
  checkPassedOn,
];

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
  for (const check of CHECKS) {
    check(on, found, report);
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
