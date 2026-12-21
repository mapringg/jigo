import { locate, stem } from "./paths.mjs";

const SYNONYMS = new Set([
  "page",
  "pages",
  "offset",
  "limit",
  "per-page",
  "page-size",
  "size",
  "count",
  "search",
  "query",
  "keyword",
  "term",
  "text",
  "sort-by",
  "sort-order",
  "order",
  "order-by",
  "direction",
  "dir",
  "start",
  "end",
  "start-date",
  "end-date",
  "since",
  "until",
  "before",
  "after",
  "preset",
  "period",
  "range-preset",
  "date-from",
  "date-to",
  "from-date",
  "to-date",
  "mode",
  "filter",
]);
const KEBAB = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SORT = /^-?[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const WRAPPERS = new Set(["catch", "optional", "_default", "default", "nullable", "nullish", "readonly"]);
const ENUMS = new Set(["range", "tab", "view"]);
const NAMES =
  "q, sort, cursor, from, to, range, tab, view, <field>-from, <field>-to, <field>-min, <field>-max or a kebab-case field name";

const kebab = (key) =>
  key
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/_/g, "-")
    .toLowerCase();

function keyName(property) {
  return property.key?.name ?? property.key?.value;
}

function kindOf(node) {
  if (node?.type !== "CallExpression" || node.callee.type !== "MemberExpression") return null;
  const { object, property } = node.callee;
  if (object.type === "Identifier") return { kind: property.name, node };
  if (object.type === "MemberExpression" && object.object.type === "Identifier")
    return { kind: `${object.property.name}.${property.name}`, node };
  if (object.type === "CallExpression") return kindOf(object);
  return null;
}

function schema(node) {
  let current = kindOf(node);
  while (current && WRAPPERS.has(current.kind)) current = kindOf(current.node.arguments[0]);
  if (current?.kind === "array") current = { ...kindOf(current.node.arguments[0]), array: true };
  return current;
}

function literals(node, consts) {
  let list = node?.type === "Identifier" ? consts.get(node.name) : node;
  while (list?.type === "TSAsExpression" || list?.type === "TSSatisfiesExpression") list = list.expression;
  if (list?.type !== "ArrayExpression") return null;
  return list.elements.map((item) => (item?.type === "Literal" && typeof item.value === "string" ? item.value : null));
}

function valueProblem(key, value, consts) {
  const found = schema(value);
  if (!found) return null;
  const values = found.kind === "enum" ? literals(found.node.arguments[0], consts) : null;
  if (key === "sort") {
    if (found.kind !== "enum")
      return 'Make sort a z.enum of kebab-case fields, with a leading - for descending, such as "-created-at".';
    if (values?.some((item) => item === null || !SORT.test(item)))
      return 'Write sort values in kebab-case with a leading - for descending, such as "-created-at".';
    return null;
  }
  if (ENUMS.has(key) && found.kind !== "enum") return `Make ${key} a z.enum of kebab-case values.`;
  if (values?.some((item) => item === null || !KEBAB.test(item)))
    return `Use kebab-case values in ${key}'s z.enum, such as "last-7-days".`;
  if ((key === "from" || key === "to" || /-(?:from|to)$/.test(key)) && !/^iso\.(?:date|datetime)$/.test(found.kind))
    return `Parse ${key} with z.iso.date() or z.iso.datetime().`;
  if (key === "cursor" && found.kind !== "string") return "Parse cursor as an opaque z.string().";
  return null;
}

function keyProblem(key) {
  const normal = kebab(key);
  if (SYNONYMS.has(normal) || (normal.length === 1 && normal !== "q"))
    return `Rename ${key} to a standard param name: ${NAMES}.`;
  if (!KEBAB.test(key)) return `Rename ${key} to kebab-case, such as ${normal}.`;
  return null;
}

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Name search params from the shared kebab-case vocabulary, because one vocabulary keeps URLs and filters the same in every app.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    const imports = new Map();
    const consts = new Map();
    const visitors = {
      ImportDeclaration(node) {
        for (const specifier of node.specifiers) imports.set(specifier.local.name, node.source.value);
      },
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && node.init) consts.set(node.id.name, node.init);
      },
      Property(node) {
        if (where?.kind !== "vite" || keyName(node) !== "validateSearch") return;
        const value = node.value.type === "MemberExpression" ? node.value.object : node.value;
        const source = value.type === "Identifier" ? imports.get(value.name) : null;
        if (!source || !source.replace(/\.[cm]?[jt]sx?$/, "").endsWith("-params"))
          context.report({ node, message: "Set validateSearch to the params schema from <feature>-params.ts." });
      },
    };
    if (stem(context.filename).endsWith("-params")) {
      const objects = [];
      visitors.CallExpression = (node) => {
        if (node.callee.type === "MemberExpression" && node.callee.property.name === "object") objects.push(node);
      };
      visitors["Program:exit"] = () => {
        for (const node of objects)
          for (const property of node.arguments[0]?.properties ?? []) {
            if (property.type !== "Property") continue;
            if (property.computed) {
              context.report({ node: property, message: "Use a literal kebab-case key instead of a computed one." });
              continue;
            }
            const key = keyName(property);
            const message = key && (keyProblem(key) ?? valueProblem(key, property.value, consts));
            if (message) context.report({ node: property, message });
          }
      };
    }
    return visitors;
  },
};
