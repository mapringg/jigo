import { readFileSync } from "node:fs";
import path from "node:path";

import type { Edit, Node, Report, Source, Visitor } from "./repairs.ts";
import { child, isTaken, list, rename, text } from "./repairs.ts";

const UPPER = /^[A-Z][A-Z\d_]*$/u;
const CHANGES =
  /^(?:add|clear|copyWithin|delete|fill|pop|push|reverse|set|shift|sort|splice|unshift)$/u;

const upper = (name: string) =>
  name
    .replaceAll(/(?<=[a-z\d])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/gu, "_")
    .toUpperCase();

const cannotUse = (source: Source, name: string) =>
  name in globalThis || isTaken(source, name);

function bare(node: Node | undefined): Node | undefined {
  return /^TS(?:As|Satisfies)Expression$/u.test(node?.type ?? "")
    ? bare(child(node, "expression"))
    : node;
}

const partsOf: Record<string, (node: Node) => (Node | undefined)[]> = {
  Literal: () => [],
  TemplateLiteral: (node) => list(node, "expressions"),
  UnaryExpression: (node) => [child(node, "argument")],
  SpreadElement: (node) => [child(node, "argument")],
  BinaryExpression: (node) => [child(node, "left"), child(node, "right")],
  ArrayExpression: (node) => list(node, "elements"),
  ObjectExpression: (node) => list(node, "properties"),
  Property: (node) => [
    child(node, "value"),
    ...(node.computed === true ? [child(node, "key")] : []),
  ],
  NewExpression: (node) =>
    /^(?:Map|Set)$/u.test(text(child(node, "callee"), "name")) &&
    list(node, "arguments").length === 1
      ? list(node, "arguments")
      : [undefined],
  TaggedTemplateExpression: (node) =>
    text(child(node, "tag", "object"), "name") === "String" &&
    text(child(node, "tag", "property"), "name") === "raw"
      ? list(child(node, "quasi"), "expressions")
      : [undefined],
};

function isFixed(wrapped: Node | undefined): boolean {
  const node = bare(wrapped);
  if (node?.type === "Identifier") {
    return UPPER.test(text(node, "name"));
  }
  const parts = node && partsOf[node.type]?.(node);
  return parts?.every((part) => isFixed(part)) ?? false;
}

function isConstant(wrapped: Node | undefined) {
  const node = bare(wrapped);
  const isName = node?.type === "Identifier";
  const isYesOrNothing = /^(?:true|false|null)$/u.test(text(node, "raw"));
  const isEmpty =
    /^(?:Array|Object)Expression$/u.test(node?.type ?? "") &&
    [...list(node, "elements"), ...list(node, "properties")].length === 0;
  return !isName && !isYesOrNothing && !isEmpty && isFixed(node);
}

const isSame = (a: Node | undefined, b: Node) =>
  a?.range[0] === b.range[0] && a.range[1] === b.range[1];

function isChanged(node: Node): boolean {
  const { parent } = node;
  if (parent?.type === "CallExpression") {
    return (
      text(child(parent, "callee", "object"), "name") === "Object" &&
      text(child(parent, "callee", "property"), "name") === "assign" &&
      isSame(list(parent, "arguments")[0], node)
    );
  }
  if (
    parent?.type !== "MemberExpression" ||
    !isSame(child(parent, "object"), node)
  ) {
    return false;
  }
  const around = parent.parent;
  return (
    around?.type === "UpdateExpression" ||
    around?.operator === "delete" ||
    (around?.type === "AssignmentExpression" &&
      isSame(child(around, "left"), parent)) ||
    (around?.type === "CallExpression" &&
      isSame(child(around, "callee"), parent) &&
      CHANGES.test(text(child(parent, "property"), "name"))) ||
    isChanged(parent)
  );
}

const TOP_CONSTANT =
  ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration[kind='const'] > VariableDeclarator[id.type='Identifier']";

export const constantHabit = (source: Source, report: Report): Visitor => ({
  [TOP_CONSTANT]: (node) => {
    const id = child(node, "id");
    const name = text(id, "name");
    const [variable] = source.getDeclaredVariables(node);
    if (
      !id ||
      !variable ||
      UPPER.test(name) ||
      !isConstant(child(node, "init")) ||
      variable.references.some(({ identifier }) => isChanged(identifier))
    ) {
      return;
    }
    const to = upper(name);
    const isFree = !cannotUse(source, to);
    report(
      id,
      `Name it ${isFree ? to : `in UPPER_CASE, but not ${to}, which is taken here`}. A constant at the top of a file is UPPER_CASE when it is a text, a number, a pattern, a sum of those, or a list, object, Set or Map. It may hold only those, true, false, null and other UPPER_CASE names. With anything else in it, such as a call or a function, or when this file changes it, it stays camelCase.`,
      isFree ? rename(variable, to) : [],
    );
  },
});

const exportsName = (words: string, name: string) =>
  new RegExp(
    String.raw`^export (?:async )?(?:const|function|class|type) ${name}\b|^export (?:type )?\{[^}]*\b${name}\s*[,}]`,
    "mu",
  ).test(words);

const files = new Map<string, string>();

function readImported(from: string, folder: string) {
  try {
    const file = Bun.resolveSync(from, folder);
    if (file.includes("/node_modules/") || !/\.tsx?$/u.test(file)) {
      return "";
    }
    const words = files.get(file) ?? readFileSync(file, "utf8");
    files.set(file, words);
    return words;
  } catch {
    return "";
  }
}

type Context = {
  filename: string;
  sourceCode: Source;
  report: (problem: {
    node: Node;
    message: string;
    fix: (fixer: { replaceTextRange: (...edit: Edit) => unknown }) => unknown;
  }) => void;
};

export const renamedImports = {
  meta: { type: "problem", schema: [], fixable: "code" },
  create({ filename, sourceCode, report }: Context): Visitor {
    const visit = (node: Node) => {
      const isImport = node.type === "ImportSpecifier";
      const wanted = child(node, isImport ? "imported" : "local");
      const name = text(wanted, "name");
      const to = upper(name);
      if (!wanted || name === to || cannotUse(sourceCode, to)) {
        return;
      }
      const from = text(child(node.parent, "source"), "value");
      const words = readImported(from, path.dirname(filename));
      if (exportsName(words, name) || !exportsName(words, to)) {
        return;
      }
      const [start] = wanted.range;
      const here = child(node, isImport ? "local" : "exported");
      const [variable] = sourceCode.getDeclaredVariables(node);
      const uses =
        isImport && variable && here?.range[0] === start
          ? rename(variable, to)
          : [];
      const edits: Edit[] = [[[start, start + name.length], to], ...uses];
      report({
        node,
        message: `Import ${to}. ${from} has no ${name}.`,
        fix: (fixer) => edits.map((edit) => fixer.replaceTextRange(...edit)),
      });
    };
    return {
      ImportSpecifier: visit,
      "ExportNamedDeclaration[source] > ExportSpecifier": visit,
    };
  },
};
