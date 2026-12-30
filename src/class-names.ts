import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

type Range = [number, number];
type Node = {
  type: string;
  range: Range;
  parent?: Node;
  [key: string]: unknown;
};
type Reference = { identifier: Node; writeExpr?: Node | null };
type Scope = {
  set: Map<string, { references: Reference[] }>;
  upper: Scope | null;
};
type ScopeOf = (node: Node) => Scope;
type Fixer = { replaceTextRange: (range: Range, text: string) => void };
type Context = {
  filename: string;
  cwd: string;
  sourceCode: { getScope: (node: Node) => Scope };
  report: (problem: {
    node: Node;
    message: string;
    fix?: (fixer: Fixer) => void;
  }) => void;
};

const CN = "#/lib/cn.ts";
const SCREENS = /^(?<area>apps\/[^/]+|packages\/ui)\/src\/(?!lib\/cn\.ts$)/u;
const LIBRARIES = /^(?:clsx|tailwind-merge|cn|classnames)(?:\/|$)/u;
const OLD_HELPERS = /^(?:cn|@repo\/ui\/cn)$/u;
const USES_A_HELPER =
  /\bfrom\s*["'](?:clsx|tailwind-merge|cn|classnames|@repo\/ui\/cn|#\/lib\/cn\.ts)["']/u;
const EXPORTS_CN =
  /\bexport\s+(?:(?:function|const)\s+cn\b|\{[^}]*\bcn\s*[,}])/u;

const FROM_CN = `Import { cn } from "${CN}", which knows the project's own style names. jigo fix writes that file.`;
const JOIN =
  'Join class names with cn("...", isOpen && "...", className) from #/lib/cn.ts, so a later class replaces an earlier one that clashes.';

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null && "type" in value;
}
const nodes = (...values: unknown[]) =>
  values.flat().filter((value) => isNode(value));

const nameOf = (value: unknown) => {
  const name = isNode(value) ? (value.name ?? value.value) : undefined;
  return typeof name === "string" ? name : "";
};
const named = (value: unknown, name: string) =>
  isNode(value) && value.name === name;
const isHelper = (value: unknown) => named(value, "cn") || named(value, "cva");

function isJoin({
  type,
  expressions,
  operator,
  callee,
  arguments: given,
}: Node) {
  return (
    (type === "TemplateLiteral" && nodes(expressions).length > 0) ||
    (type === "BinaryExpression" && operator === "+") ||
    (type === "AssignmentExpression" && operator === "+=") ||
    (type === "CallExpression" &&
      isNode(callee) &&
      named(callee.property, "join") &&
      nodes(given)[0]?.value === " ")
  );
}

const RESULTS: Record<string, string[]> = {
  ConditionalExpression: ["consequent", "alternate"],
  ArrayExpression: ["elements"],
  ArrowFunctionExpression: ["body"],
  BlockStatement: ["body"],
  IfStatement: ["consequent", "alternate"],
  ReturnStatement: ["argument"],
  JSXExpressionContainer: ["expression"],
  ParenthesizedExpression: ["expression"],
  ChainExpression: ["expression"],
  TSAsExpression: ["expression"],
  TSSatisfiesExpression: ["expression"],
  TSNonNullExpression: ["expression"],
};

function writesTo(scope: Scope | null, name: string): Reference[] {
  return scope === null
    ? []
    : (scope.set.get(name)?.references ?? writesTo(scope.upper, name)).filter(
        ({ writeExpr }) => isNode(writeExpr),
      );
}

function writtenTo(node: Node, scopeOf: ScopeOf) {
  return writesTo(scopeOf(node), nameOf(node)).flatMap(
    ({ identifier: { parent }, writeExpr }) => {
      if (parent?.type === "AssignmentExpression" && parent.operator === "+=") {
        return [parent];
      }
      return /^(?:VariableDeclarator|AssignmentExpression)$/u.test(
        parent?.type ?? "",
      )
        ? nodes(writeExpr)
        : [];
    },
  );
}

function partsOf(
  node: Node,
  scopeOf: ScopeOf,
  trail = new Set<Node>(),
): Node[] {
  if (node.type === "Identifier") {
    return writtenTo(node, scopeOf);
  }
  if (node.type === "MemberExpression") {
    const objectsIn = (from: Node): Node[] => {
      if (from.type === "ObjectExpression") {
        return [from];
      }
      if (trail.has(from)) {
        return [];
      }
      trail.add(from);
      return partsOf(from, scopeOf, trail).flatMap((part) => objectsIn(part));
    };
    const name = node.computed === true ? "" : nameOf(node.property);
    return nodes(node.object)
      .flatMap((object) => objectsIn(object))
      .flatMap(({ properties }) => nodes(properties))
      .filter(({ key }) => name === "" || nameOf(key) === name)
      .flatMap(({ value }) => nodes(value));
  }
  if (node.type === "LogicalExpression") {
    return nodes(node.operator === "&&" ? [] : node.left, node.right);
  }
  if (node.type === "ObjectExpression") {
    return nodes(node.properties).flatMap(({ computed, key, value }) =>
      nodes(computed === true ? key : [], value),
    );
  }
  if (node.type === "CallExpression") {
    return isHelper(node.callee) ? nodes(node.arguments) : [];
  }
  return nodes(...(RESULTS[node.type] ?? []).map((key) => node[key]));
}

function isOldHelper(from: string, file: string, area: string) {
  if (OLD_HELPERS.test(from)) {
    return true;
  }
  const target = from.startsWith("#/")
    ? path.join(area, "src", from.slice(2))
    : path.join(path.dirname(file), from);
  if (from === CN || !/^(?:#\/|\.)/u.test(from) || !existsSync(target)) {
    return false;
  }
  const text = readFileSync(target, "utf8");
  return USES_A_HELPER.test(text) && EXPORTS_CN.test(text);
}

function checkImport({ report, filename }: Context, area: string, node: Node) {
  const [source] = nodes(node.source);
  const from = nameOf(source);
  const specifiers = nodes(node.specifiers);
  const takesCn =
    node.type === "ImportDeclaration" &&
    specifiers.some(({ imported }) => named(imported, "cn"));
  if (takesCn && isOldHelper(from, filename, area)) {
    report({
      node,
      message: FROM_CN,
      ...(source && specifiers.length === 1
        ? {
            fix: (fixer) => fixer.replaceTextRange(source.range, `"${CN}"`),
          }
        : {}),
    });
  } else if (LIBRARIES.test(from)) {
    report({ node, message: FROM_CN });
  }
}

export const classNames = {
  meta: { type: "problem", fixable: "code", schema: [] },
  create(context: Context) {
    const { filename, cwd, sourceCode, report } = context;
    const area = SCREENS.exec(filename.slice(cwd.length + 1))?.groups?.area;
    if (area === undefined) {
      return {};
    }
    const seen = new Set<Node>();
    const scopeOf = (node: Node) => sourceCode.getScope(node);
    const look = (node: Node) => {
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      if (isJoin(node)) {
        report({ node, message: JOIN });
        return;
      }
      for (const part of partsOf(node, scopeOf)) {
        look(part);
      }
    };
    return {
      ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source]":
        (node: Node) => checkImport(context, path.join(cwd, area), node),
      "JSXAttribute[name.name=/(^c|C)lass(Name)?$/], Property[key.name=/^className$|ClassName$/]":
        (node: Node) => {
          for (const value of nodes(node.value)) {
            look(value);
          }
        },
      "CallExpression[callee.name=/^(cn|cva)$/]": look,
    };
  },
};
