import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { screens } from "../helpers/apps.ts";

type Range = [number, number];
type Node = {
  type: string;
  range: Range;
  parent?: Node;
  [key: string]: unknown;
};
type Fixer = { replaceTextRange: (range: Range, text: string) => void };
type Context = {
  filename: string;
  cwd: string;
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

const SPACE = String.raw`[value.raw=/\s|\\[nt]/]`;
const JOINS = [
  `TemplateLiteral[expressions.length>0]:has(> TemplateElement${SPACE})`,
  `BinaryExpression[operator='+']:has(:matches(Literal[raw=/\\s/], TemplateElement${SPACE}))`,
  "CallExpression[callee.property.name='join'][arguments.0.value=' ']",
].join(", ");
const CLASS_NAMES = [
  "JSXAttribute[name.name=/^class(Name)?$|ClassName$/]",
  "Property[key.name=/^className$|ClassName$/]",
  "CallExpression[callee.name=/^(cn|cva)$/]",
].join(", ");
const JOINED = `:matches(${CLASS_NAMES}) :matches(${JOINS}):not(BinaryExpression[operator=/^([!=]==?|[<>]=?)$/] *)`;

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
    const { filename, cwd, report } = context;
    const area = AREA.exec(filename.slice(cwd.length + 1))?.groups?.area;
    if (area === undefined || !SCREENS.has(area)) {
      return {};
    }
    return {
      ":matches(ImportDeclaration, ImportExpression, ExportNamedDeclaration, ExportAllDeclaration)[source]":
        (node: Node) => checkImport(context, path.join(cwd, area), node),
      [JOINED]: (node: Node) => report({ node, message: JOIN }),
    };
  },
};
