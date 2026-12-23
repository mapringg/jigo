import { FUNCTIONS, bare, keyOf, memberName, walk } from "./source.mjs";

const SCOPES = new Set([
  "Program",
  "BlockStatement",
  "StaticBlock",
  "SwitchStatement",
  "CatchClause",
  "ForStatement",
  "ForInStatement",
  "ForOfStatement",
  ...FUNCTIONS,
]);

const NAMED = new Set(["ClassDeclaration", "TSModuleDeclaration", "TSEnumDeclaration", "TSImportEqualsDeclaration"]);

function bind(pattern, source, add, path = []) {
  if (!pattern) return;
  if (pattern.type === "Identifier") add(pattern.name, { ...source, path });
  else if (pattern.type === "AssignmentPattern") bind(pattern.left, source, add, path);
  else if (pattern.type === "TSParameterProperty") bind(pattern.parameter, source, add, path);
  else if (pattern.type === "RestElement") bind(pattern.argument, source, add, path);
  else if (pattern.type === "ArrayPattern")
    for (const item of pattern.elements) bind(item, source, add, [...path, null]);
  else if (pattern.type === "ObjectPattern")
    for (const item of pattern.properties) {
      if (item.type === "RestElement") bind(item, source, add, path);
      else bind(item.value, source, add, [...path, keyOf(item)]);
    }
}

export class Scope {
  constructor(program) {
    this.program = program;
    this.scopes = new Map();
    this.homes = new Map();
    walk(program, (node, ancestors) => {
      this.homes.set(node, ancestors.findLast(({ type }) => SCOPES.has(type)) ?? program);
      this.declare(node, ancestors);
    });
  }

  adder(scope) {
    if (!this.scopes.has(scope)) this.scopes.set(scope, new Map());
    return (name, binding) => this.scopes.get(scope).set(name, binding);
  }

  declare(node, ancestors) {
    const home = this.homes.get(node);
    if (node.type === "ImportDeclaration") {
      for (const specifier of node.specifiers) {
        const names = { ImportNamespaceSpecifier: "*", ImportDefaultSpecifier: "default" };
        const name = names[specifier.type] ?? specifier.imported.name ?? specifier.imported.value;
        const typeOnly = node.importKind === "type" || specifier.importKind === "type";
        this.adder(home)(specifier.local.name, { from: node.source.value, name, node, typeOnly, path: [] });
      }
    } else if (node.type === "VariableDeclaration") {
      const outer = ancestors.findLast(({ type }) => FUNCTIONS.has(type) || type === "Program");
      const add = this.adder(node.kind === "var" ? outer : home);
      for (const { id, init } of node.declarations) bind(id, { init, home }, add);
    } else if (FUNCTIONS.has(node.type)) {
      if (node.id && node.type === "FunctionDeclaration") this.adder(home)(node.id.name, { path: [] });
      for (const param of node.params) bind(param, { param, of: node }, this.adder(node));
    } else if (NAMED.has(node.type) && node.id?.name) this.adder(home)(node.id.name, { path: [] });
    else if (node.type === "CatchClause") bind(node.param, {}, this.adder(node));
  }

  find(identifier) {
    for (let scope = this.homes.get(identifier); scope; scope = this.homes.get(scope)) {
      const binding = this.scopes.get(scope)?.get(identifier.name);
      if (binding) return binding;
      if (scope.type === "Program") return null;
    }
    return null;
  }

  origin(input) {
    const node = bare(input);
    if (node?.type !== "Identifier") return null;
    const binding = this.find(node);
    if (binding?.param) return binding;
    const next = binding?.init && this.origin(binding.init);
    return next ? { ...next, path: [...next.path, ...binding.path] } : null;
  }
}

export function chainRoot(input) {
  let node = bare(input);
  while (node?.type === "CallExpression" && bare(node.callee)?.type === "MemberExpression") {
    if (memberName(bare(node.callee)) === "createApp") return node;
    node = bare(bare(node.callee).object);
  }
  return node;
}
