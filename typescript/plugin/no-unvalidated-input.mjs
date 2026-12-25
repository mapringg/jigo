import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { bare, isInlineFunction, parse } from "../../core/source.mjs";
import {
  FUNCTION,
  METHODS,
  handlerOf,
  honoRule,
  keyName,
  property,
  routeRule,
  stringValue,
  together,
} from "./hono.mjs";
import { importedName } from "./paths.mjs";

const RAW = new Set(["query", "queries", "param", "json", "text", "formData", "parseBody", "arrayBuffer", "blob"]);
const RAW_BODY = new Set(["text", "arrayBuffer", "blob"]);
const SLOTS = new Set(["param", "query", "header", "cookie", "form", "json", "response"]);
const OWN = /^(?:#|\.{1,2})\//;

const DESCRIPTION = "Read only input that a schema checked, because bad requests should fail before any logic runs.";

const inMiddleware = (where) => where.local.startsWith("src/middleware/");

const raw = honoRule(DESCRIPTION, ({ where, report }) => ({
  CallExpression(node) {
    const method = property(node.callee);
    if (property(node.callee.object) !== "req") return;
    if (method === "valid" && inMiddleware(where))
      report(
        node,
        "Call this from the handler with its checked input; middleware runs before defineHandler checks anything, so c.req.valid() is empty here.",
      );
    if (!RAW.has(method)) return;
    if (where.feature === "webhooks" && RAW_BODY.has(method)) return;
    report(
      node,
      "Name a schema in factory.defineHandler({ param, query, json, form }) and read the input from the handler's second argument.",
    );
  },
}));

function exportsFunction(where, source, name) {
  const path = source.startsWith("#/")
    ? source.slice(2)
    : `${where.local.slice("src/".length).split("/").slice(0, -1).join("/")}/${source}`;
  const file = join(where.root, where.base, "src", path.replace(/(?:\.ts)?$/, ".ts"));
  if (!existsSync(file)) return false;
  const { body } = parse(file, readFileSync(file, "utf8")).program;
  const specifier = body.flatMap((node) => node.specifiers ?? []).find(({ exported }) => exported?.name === name);
  const local = specifier?.local.name ?? name;
  return body.some((node) => {
    const declaration = node.declaration ?? node;
    if (declaration.type === "FunctionDeclaration") return declaration.id?.name === local;
    return (
      declaration.type === "VariableDeclaration" &&
      declaration.declarations.some(({ id, init }) => id.name === local && isInlineFunction(bare(init)))
    );
  });
}

function schemaProblem(name, value, where, imports) {
  if (FUNCTION.has(value.type))
    return `Pass a schema from schema.ts as ${name} instead of a function, which checks only what its author remembered.`;
  const made = value.type === "CallExpression" ? value.callee : value;
  const root = made.type === "MemberExpression" && value === made ? made.object : made;
  const found = root.type === "Identifier" ? imports.get(root.name) : null;
  if (!found || !OWN.test(found.source)) return `Write this ${name} schema in schema.ts and import it by name.`;
  if (value.type === "Identifier" && exportsFunction(where, found.source, found.name))
    return `Pass a schema as ${name} instead of the function ${value.name}, which checks only what its author remembered.`;
  return null;
}

function optionProblems({ options, option }, path, where, imports) {
  const found = [];
  if (options && (options.type !== "ObjectExpression" || options.properties.some((item) => keyName(item) === null)))
    return [[options, "Write each option of factory.defineHandler here by name, so a reader sees every check."]];
  if (path?.includes("/:") && !option("param"))
    found.push([null, "Add param, a schema from schema.ts, for the parameters in this path."]);
  for (const item of options?.properties ?? []) {
    const name = keyName(item);
    if (name === "body")
      found.push([item, "Use json or form instead of body, which also accepts a form from another website."]);
    const problem = SLOTS.has(name) ? schemaProblem(name, item.value, where, imports) : null;
    if (problem) found.push([item.value, problem]);
  }
  return found;
}

const options = routeRule(
  DESCRIPTION,
  (node, method, { where, imports, report }) => {
    const route = METHODS.has(method) ? handlerOf(node) : null;
    if (!route) return;
    for (const [at, message] of optionProblems(route, stringValue(node.arguments[0]), where, imports))
      report(at ?? node.arguments[0], message);
  },
  {
    app: true,
    extra: (scope) => {
      scope.imports = new Map();
      return {
        ImportDeclaration(node) {
          for (const specifier of node.specifiers)
            scope.imports.set(specifier.local.name, { source: node.source.value, name: importedName(specifier) });
        },
      };
    },
  },
);

export default { meta: raw.meta, create: (context) => together(raw.create(context), options.create(context)) };
