import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { screens } from "./apps.ts";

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
type Place = { scopeOf: ScopeOf; isInCn: boolean };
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
const AREA = /^(?<area>apps\/[^/]+|packages\/ui)\/src\/(?!lib\/cn\.ts$)/u;
const SCREENS = new Set(["packages/ui", ...screens]);
const LIBRARIES = /^(?:clsx|tailwind-merge|cn|classnames)(?:\/|$)/u;
const OLD_HELPERS = /^(?:cn|@repo\/ui\/cn)$/u;
const USES_A_HELPER =
  /\bfrom\s*["'](?:clsx|tailwind-merge|cn|classnames|@repo\/ui\/cn|#\/lib\/cn\.ts)["']/u;
const EXPORTS_CN =
  /\bexport\s+(?:(?:function|const)\s+cn\b|\{[^}]*\bcn\s*[,}])/u;
const PASSES_CN_ON =
  /^export\s*\{(?:[^}]*,)?\s*cn\s*(?:,[^}]*)?\}\s*from\s*["'](?:cn|#\/lib\/cn\.ts)["']/mu;
const TAKES_CLSX =
  /^import\s*\{(?:[^}]*,)?\s*clsx\s*(?:,[^}]*)?\}\s*from\s*["']clsx["']/mu;
const TAKES_MERGE =
  /^import\s*\{(?:[^}]*,)?\s*twMerge\s*(?:,[^}]*)?\}\s*from\s*["']tailwind-merge["']/mu;
const ONLY_MERGES =
  /^export\s+(?:function\s+cn|const\s+cn\s*=)\s*\(\s*\.{3}(?<all>\w+)\b[^(),]*\)(?:\s*:\s*string)?\s*(?:\{\s*return|=>)\s*twMerge\(clsx\((?:\.{3})?\k<all>\)\)(?:;?\s*\}|;)/mu;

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
const valueOf = (object: unknown, name: string) =>
  nodes(isNode(object) ? object.properties : [])
    .filter(({ key }) => nameOf(key) === name)
    .flatMap(({ value }) => nodes(value));

const PIECES: Record<string, string[]> = {
  TemplateLiteral: ["quasis", "expressions"],
  BinaryExpression: ["left", "right"],
  AssignmentExpression: ["right"],
  ConditionalExpression: ["consequent", "alternate"],
  LogicalExpression: ["left", "right"],
};
const hasSpace = (node: Node): boolean =>
  /^(?:Literal|TemplateElement)$/u.test(node.type)
    ? /\s|\\[nt]/u.test(JSON.stringify(node.value ?? ""))
    : nodes(...(PIECES[node.type] ?? []).map((key) => node[key])).some(
        (piece) => hasSpace(piece),
      );

const isLone = ({ expressions, quasis }: Node) =>
  nodes(expressions).length < 2 &&
  nodes(quasis).every(({ value }) => /"raw":""/u.test(JSON.stringify(value)));

function isJoin(node: Node) {
  const { type, operator, callee, arguments: given } = node;
  if (type === "CallExpression") {
    return (
      isNode(callee) &&
      named(callee.property, "join") &&
      nodes(given)[0]?.value === " "
    );
  }
  return (
    ((type === "TemplateLiteral" &&
      nodes(node.expressions).length > 0 &&
      !isLone(node)) ||
      (type === "BinaryExpression" && operator === "+") ||
      (type === "AssignmentExpression" && operator === "+=")) &&
    hasSpace(node)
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
  { scopeOf, isInCn }: Place,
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
      return partsOf(from, { scopeOf, isInCn }, trail).flatMap((part) =>
        objectsIn(part),
      );
    };
    const [property] = nodes(node.property);
    const objects = nodes(node.object).flatMap((object) => objectsIn(object));
    if (node.computed !== true || property?.type === "Literal") {
      return objects.flatMap((object) => valueOf(object, nameOf(property)));
    }
    const all = objects
      .flatMap(({ properties }) => nodes(properties))
      .flatMap(({ value }) => nodes(value));
    return all.every(
      (value) => value.type === "ObjectExpression" || isJoin(value),
    )
      ? all
      : [];
  }
  if (node.type === "LogicalExpression") {
    return nodes(node.operator === "&&" ? [] : node.left, node.right);
  }
  if (node.type === "ObjectExpression") {
    return nodes(node.properties).flatMap(({ computed, key, value }) =>
      isInCn ? nodes(computed === true ? key : []) : nodes(value),
    );
  }
  if (node.type === "CallExpression") {
    const [base, options] = nodes(node.arguments);
    if (named(node.callee, "cva")) {
      return nodes(base, valueOf(options, "variants"));
    }
    return named(node.callee, "cn") ? nodes(node.arguments) : [];
  }
  return nodes(...(RESULTS[node.type] ?? []).map((key) => node[key]));
}

const isBare = (text: string) =>
  PASSES_CN_ON.test(text) ||
  [TAKES_CLSX, TAKES_MERGE, ONLY_MERGES].every((part) => part.test(text));

function oldHelper(from: string, file: string, area: string) {
  if (OLD_HELPERS.test(from)) {
    return from === "cn" ? "bare" : "own";
  }
  const target = from.startsWith("#/")
    ? path.join(area, "src", from.slice(2))
    : path.join(path.dirname(file), from);
  if (
    from === CN ||
    !/^(?:#\/|\.)/u.test(from) ||
    statSync(target, { throwIfNoEntry: false })?.isFile() !== true
  ) {
    return "";
  }
  const text = readFileSync(target, "utf8");
  if (isBare(text)) {
    return "bare";
  }
  return USES_A_HELPER.test(text) && EXPORTS_CN.test(text) ? "own" : "";
}

const takesOnlyTypes = ({ importKind, specifiers }: Node) =>
  importKind === "type" ||
  (nodes(specifiers).length > 0 &&
    nodes(specifiers).every((each) => each.importKind === "type"));

function checkImport({ report, filename }: Context, area: string, node: Node) {
  const [source] = nodes(node.source);
  const from = nameOf(source);
  const specifiers = nodes(node.specifiers);
  const takesCn =
    node.type === "ImportDeclaration" &&
    specifiers.some(({ imported }) => named(imported, "cn"));
  const helper = takesCn ? oldHelper(from, filename, area) : "";
  if (helper !== "") {
    report({
      node,
      message: FROM_CN,
      ...(source && specifiers.length === 1 && helper === "bare"
        ? {
            fix: (fixer) => fixer.replaceTextRange(source.range, `"${CN}"`),
          }
        : {}),
    });
  } else if (LIBRARIES.test(from) && !takesOnlyTypes(node)) {
    report({ node, message: FROM_CN });
  }
}

export const classRule = {
  meta: { type: "problem", fixable: "code", schema: [] },
  create(context: Context) {
    const { filename, cwd, sourceCode, report } = context;
    const area = AREA.exec(filename.slice(cwd.length + 1))?.groups?.area;
    if (area === undefined || !SCREENS.has(area)) {
      return {};
    }
    const seen = new Set<Node>();
    const scopeOf = (node: Node) => sourceCode.getScope(node);
    const look = (node: Node, isInCn = false) => {
      if (seen.has(node)) {
        return;
      }
      seen.add(node);
      if (isJoin(node)) {
        report({ node, message: JOIN });
        return;
      }
      const isCn =
        node.type === "CallExpression" ? named(node.callee, "cn") : isInCn;
      for (const part of partsOf(node, { scopeOf, isInCn: isCn })) {
        look(part, isCn);
      }
    };
    return {
      ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source]":
        (node: Node) => checkImport(context, path.join(cwd, area), node),
      "JSXAttribute[name.name=/^class(Name)?$|ClassName$/], Property[key.name=/^className$|ClassName$/]":
        (node: Node) => {
          for (const value of nodes(node.value)) {
            look(value);
          }
        },
      "CallExpression[callee.name=/^(cn|cva)$/]": (node: Node) => look(node),
    };
  },
};
