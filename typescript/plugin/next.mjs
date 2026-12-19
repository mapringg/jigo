import { locate, moduleVisitors } from "./paths.mjs";

const FUNCTION = ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression"];

export function directiveList(body) {
  const found = [];
  for (const node of Array.isArray(body) ? body : []) {
    if (node.type !== "ExpressionStatement" || typeof node.directive !== "string") break;
    found.push(node.directive);
  }
  return found;
}

export function enclosingFunction(node) {
  for (let current = node.parent; current; current = current.parent)
    if (FUNCTION.includes(current.type)) return current;
  return null;
}

export function propsType(node) {
  for (let child = node; child.parent; child = child.parent) {
    const current = child.parent;
    if (current.type === "TSTypeAliasDeclaration" || current.type === "TSInterfaceDeclaration")
      return current.id.name.endsWith("Props");
    if (FUNCTION.includes(current.type)) {
      const name = current.id?.name ?? (current.parent?.type === "VariableDeclarator" ? current.parent.id.name : "");
      return current.params.includes(child) && /^[A-Z]/.test(name);
    }
  }
  return false;
}

export function nextRule(description, create) {
  return {
    meta: { type: "problem", docs: { description } },
    create(context) {
      const where = locate(context.filename);
      if (where?.kind !== "next") return {};
      return create(context, where);
    },
  };
}

export const runtimeImports = (visit) =>
  moduleVisitors((source, node, specifiers) => {
    if (
      node.importKind === "type" ||
      node.exportKind === "type" ||
      (specifiers.length && specifiers.every((item) => item.importKind === "type" || item.exportKind === "type"))
    )
      return;
    visit(source, node, specifiers);
  });

export function binding(context, id) {
  for (let scope = context.sourceCode.getScope(id); scope; scope = scope.upper) {
    const variable = scope.set.get(id.name);
    if (variable) return variable.defs[0]?.node;
  }
  return null;
}

export function cacheCall(context, node) {
  const id = node.callee;
  if (id.type === "MemberExpression" && !id.computed && id.object.type === "Identifier") {
    const spec = binding(context, id.object);
    return spec?.type === "ImportNamespaceSpecifier" && spec.parent.source.value === "next/cache"
      ? id.property.name
      : null;
  }
  if (id.type !== "Identifier") return null;
  const spec = binding(context, id);
  if (!spec) return id.name;
  return spec.type === "ImportSpecifier" && spec.parent.source.value === "next/cache" ? spec.imported.name : null;
}

export function promiseType(node) {
  const type = node.typeAnnotation?.typeAnnotation;
  return type?.type === "TSTypeReference" && type.typeName.name === "Promise" ? type : null;
}

export const functions = (visit) => Object.fromEntries(FUNCTION.map((type) => [type, visit]));

export function boundary(node) {
  const tag = node.openingElement.name;
  return tag.type === "JSXIdentifier"
    ? tag.name === "Section" || tag.name === "Suspense"
    : tag.type === "JSXMemberExpression" && tag.object.name === "React" && tag.property.name === "Suspense";
}
