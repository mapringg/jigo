import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { parseSync } from "oxc-parser";

import { directiveList, nextRule, runtimeImports } from "./next.mjs";
import { importedName, stem } from "./paths.mjs";

function localModule(source, filename, where) {
  const base = source.startsWith(".")
    ? resolve(dirname(filename), source)
    : /^[#@]\//.test(source)
      ? resolve(where.root, where.base, "src", source.slice(2))
      : null;
  if (!base) return null;
  for (const path of new Set([base, stem(base), resolve(base, "index")])) {
    for (const ext of ["", ".tsx", ".ts", ".jsx", ".js"]) {
      const file = path + ext;
      if (/\.[jt]sx?$/.test(file) && statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
    }
  }
  return null;
}

function serverImport(file, specifiers) {
  const { program, errors } = parseSync(file, readFileSync(file, "utf8"), { preserveParens: false });
  if (errors.length) return false;
  const body = program.body;
  if (
    body.some(
      (node) => node.type === "ImportDeclaration" && node.source.value === "server-only" && node.importKind !== "type",
    )
  )
    return true;
  if (directiveList(body).some((value) => value === "use client" || value === "use server")) return false;
  const names = new Set(
    specifiers
      .filter((item) => item.importKind !== "type" && item.exportKind !== "type")
      .map((item) => (item.type === "ImportDefaultSpecifier" ? "default" : importedName(item))),
  );
  return componentExports(body).some((name) => !specifiers.length || names.has(null) || names.has(name));
}

function asyncView(fn) {
  if (!fn?.async || !fn.body) return false;
  const jsx = (node) => node?.type === "JSXElement" || node?.type === "JSXFragment";
  return (
    jsx(fn.body) ||
    (fn.body.type === "BlockStatement" &&
      fn.body.body.some((statement) => statement.type === "ReturnStatement" && jsx(statement.argument)))
  );
}

function componentExports(body) {
  const components = new Set();
  const exported = [];
  for (const node of body) {
    const decl = node.declaration ?? node;
    if (node.type === "ExportDefaultDeclaration") {
      if (asyncView(decl)) exported.push(["default", null]);
      else if (decl.type === "Identifier") exported.push(["default", decl.name]);
    }
    if (decl.type === "FunctionDeclaration" && decl.id && asyncView(decl)) components.add(decl.id.name);
    if (decl.type === "VariableDeclaration") {
      for (const item of decl.declarations) if (asyncView(item.init)) components.add(item.id.name);
    }
    if (node.type !== "ExportNamedDeclaration") continue;
    if (decl.id) exported.push([decl.id.name, decl.id.name]);
    for (const item of decl.declarations ?? []) exported.push([item.id.name, item.id.name]);
    for (const item of node.specifiers) exported.push([item.exported.name, item.local.name]);
  }
  return exported.filter(([, local]) => local === null || components.has(local)).map(([name]) => name);
}

export default nextRule(
  "Pass server data to client components as props, because importing server modules into client code ships them to the browser.",
  (context, where) => {
    if (!directiveList(context.sourceCode.ast.body).includes("use client")) return {};
    return runtimeImports((source, node, specifiers) => {
      if (stem(source).endsWith(".server") || source === "server-only") {
        context.report({
          node,
          message: "Load the data in a Server Component and pass it to this client component as props.",
        });
        return;
      }
      const file = localModule(source, context.filename, where);
      if (file && serverImport(file, specifiers))
        context.report({
          node,
          message: "Render the Server Component in a server parent and pass its output or data as props.",
        });
    });
  },
);
