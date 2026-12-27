import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { FUNCTIONS, bare, parse, walk } from "../../core/source.mjs";
import { importedName, locate } from "./paths.mjs";

const OWN = /^(?:#|\.{1,2})\//;
const TYPES = new Set(["TSTypeAliasDeclaration", "TSInterfaceDeclaration", "ClassDeclaration", "TSEnumDeclaration"]);
const loaded = new Map();

export function moduleFile(where, source) {
  if (!OWN.test(source) || !where.local.startsWith("src/")) return null;
  const folder = where.local.slice("src/".length).split("/").slice(0, -1).join("/");
  const path = source.startsWith("#/") ? source.slice(2) : `${folder}/${source}`;
  const file = join(where.root, where.base, "src", path.replace(/(?:\.ts)?$/, ".ts"));
  return statSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

export function loadModule(file) {
  const { mtimeMs } = statSync(file);
  const known = loaded.get(file);
  if (known?.mtimeMs === mtimeMs) return known.module;
  const { program } = parse(file, readFileSync(file, "utf8"));
  walk(program, (node, ancestors) => {
    node.parent = ancestors.at(-1) ?? null;
  });
  const module = { program, where: locate(file) };
  loaded.set(file, { mtimeMs, module });
  return module;
}

const declared = (statement) =>
  statement.type === "ExportNamedDeclaration" && statement.declaration ? statement.declaration : statement;

function inPattern(pattern, name, key = null) {
  if (pattern?.type === "Identifier") return pattern.name === name ? { id: pattern, key } : null;
  if (pattern?.type === "AssignmentPattern") return inPattern(pattern.left, name, key);
  if (pattern?.type === "RestElement") return inPattern(pattern.argument, name, false);
  if (pattern?.type === "ArrayPattern") return first(pattern.elements, (item) => inPattern(item, name, false));
  if (pattern?.type !== "ObjectPattern") return null;
  return first(pattern.properties, (item) =>
    item.type === "RestElement"
      ? inPattern(item, name)
      : inPattern(item.value, name, key === null && !item.computed ? (item.key.name ?? item.key.value) : false),
  );
}

function first(items, find) {
  for (const item of items) {
    const found = find(item);
    if (found) return found;
  }
  return null;
}

function inDeclarators(declaration, name) {
  if (declaration?.type !== "VariableDeclaration") return null;
  return first(declaration.declarations, (declarator) => {
    const found = inPattern(declarator.id, name);
    return found && { kind: "variable", node: declarator, ...found };
  });
}

function inImport(statement, name) {
  const specifier = statement.specifiers.find(({ local }) => local.name === name);
  if (!specifier) return null;
  const isDefault = specifier.type === "ImportDefaultSpecifier";
  return { kind: "import", source: statement.source.value, name: isDefault ? "default" : importedName(specifier) };
}

function inStatement(statement, name) {
  const node = declared(statement);
  if (node.type === "ImportDeclaration") return inImport(node, name);
  if (node.type === "FunctionDeclaration" && node.id?.name === name) return { kind: "function", node };
  return inDeclarators(node, name);
}

function typeInStatement(statement, name) {
  const node = declared(statement);
  if (node.type === "ImportDeclaration") return inImport(node, name);
  return TYPES.has(node.type) && node.id?.name === name ? { kind: "type", node } : null;
}

const statementsOf = (node) => (node.type === "Program" || node.type === "BlockStatement" ? node.body : []);

export function lookup(name, from) {
  for (let node = from; node; node = node.parent) {
    const found =
      first(statementsOf(node), (statement) => inStatement(statement, name)) ??
      inDeclarators(node.type === "ForOfStatement" ? node.left : node.init, name);
    if (found) return found;
    if (!FUNCTIONS.has(node.type)) continue;
    const parameter = first(node.params, (param) => {
      const match = inPattern(param, name);
      return match && { kind: "parameter", node: param, ...match };
    });
    if (parameter) return parameter;
  }
  return null;
}

export function lookupType(name, from) {
  for (let node = from; node; node = node.parent) {
    if (node.typeParameters?.params.some((param) => (param.name.name ?? param.name) === name))
      return { kind: "type parameter", node };
    const found = first(statementsOf(node), (statement) => typeInStatement(statement, name));
    if (found) return found;
  }
  return null;
}

function exported(name, module, find, seen) {
  if (seen.has(module)) return null;
  seen.add(module);
  return first(module.program.body, (statement) => {
    if (statement.type === "ExportAllDeclaration" && !statement.exported)
      return follow({ kind: "import", source: statement.source.value, name }, module, find, seen);
    if (statement.type === "ExportDefaultDeclaration" && name === "default")
      return { binding: { kind: "value", node: statement.declaration }, module };
    if (statement.type !== "ExportNamedDeclaration") return null;
    if (statement.declaration) {
      const binding = find(name, { type: "Program", body: [statement] });
      return binding && { binding, module };
    }
    const specifier = statement.specifiers.find((item) => (item.exported.name ?? item.exported.value) === name);
    if (!specifier) return null;
    const local = importedName(specifier);
    if (statement.source)
      return follow({ kind: "import", source: statement.source.value, name: local }, module, find, seen);
    return follow(find(local, module.program), module, find, seen);
  });
}

function follow(binding, module, find, seen = new Set()) {
  if (binding?.kind !== "import") return binding && { binding, module };
  const file = moduleFile(module.where, binding.source);
  return (file && exported(binding.name, loadModule(file), find, seen)) ?? { binding, module };
}

export const resolve = (name, from, module) => follow(lookup(name, from), module, lookup);
export const resolveType = (name, from, module) => follow(lookupType(name, from), module, lookupType);

export function functionOf({ binding }) {
  if (binding.kind === "function") return binding.node;
  const value = binding.kind === "variable" && binding.key === null ? bare(binding.node.init) : null;
  return FUNCTIONS.has(value?.type) ? value : null;
}
