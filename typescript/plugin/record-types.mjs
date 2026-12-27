import { walk } from "../../core/source.mjs";
import { resolve, resolveType } from "./modules.mjs";
import { isHollow, mentionsSchema } from "./record-origin.mjs";

const OPEN = 0;
const LOOSE = 1;
const HAND = 2;
const INFERS = new Set(["infer", "output", "input"]);
const KEEPS = new Set([
  "Pick",
  "Omit",
  "Partial",
  "Required",
  "Readonly",
  "NonNullable",
  "Extract",
  "Exclude",
  "Awaited",
  "Array",
  "ReadonlyArray",
  "WithId",
  "WithoutId",
  "OptionalId",
  "OptionalUnlessRequiredId",
  "EnhancedOmit",
]);
const DERIVED = new Set(["ReturnType", "InstanceType", "Parameters"]);
const CLAIMS_NOTHING = new Set([
  "TSUnknownKeyword",
  "TSObjectKeyword",
  "TSNeverKeyword",
  "TSNullKeyword",
  "TSUndefinedKeyword",
]);

const worst = (levels) => Math.max(OPEN, ...levels);
const nameOf = (node) => (node.type === "TSQualifiedName" ? node.right.name : node.name);

function members(nodes, scope) {
  return worst(
    nodes.map((node) => {
      if (node.type === "TSPropertySignature" && !node.computed && (node.key.name ?? node.key.value) === "_id")
        return OPEN;
      if (node.type !== "TSPropertySignature" && node.type !== "TSIndexSignature") return HAND;
      return node.typeAnnotation && level(node.typeAnnotation.typeAnnotation, scope) === OPEN ? OPEN : HAND;
    }),
  );
}

function inferred(schema, { module }) {
  if (schema?.type !== "TSTypeQuery" || schema.exprName.type !== "Identifier") return LOOSE;
  const { binding, module: home } = resolve(schema.exprName.name, schema, module) ?? {};
  return binding?.kind === "variable" && binding.key === null && isHollow(binding.node.init, home) ? HAND : LOOSE;
}

function comesWithSchema(name, owner, module) {
  return (owner.params ?? []).some((param) => {
    const annotation = (param.left ?? param).typeAnnotation;
    let isFound = false;
    if (annotation)
      walk(annotation, (node) => {
        if (node.type !== "TSTypeReference") return;
        const isUsed = node.typeArguments?.params.some((arg) => arg.typeName?.name === name);
        if (!isUsed) return;
        const found = resolveType(nameOf(node.typeName), node, module);
        isFound ||=
          mentionsSchema(node.typeName) || (found?.binding.kind === "type" && mentionsSchema(found.binding.node));
      });
    return isFound;
  });
}

function reference(node, scope) {
  const name = nameOf(node.typeName);
  const args = node.typeArguments?.params ?? [];
  if (node.typeName.type === "TSQualifiedName") {
    if (INFERS.has(name)) return inferred(args[0], scope);
    return KEEPS.has(name) && args[0] ? level(args[0], scope) : LOOSE;
  }
  const { binding, module } = resolveType(name, node, scope.module) ?? {};
  if (!binding) {
    if (DERIVED.has(name)) return LOOSE;
    if (name === "Record") return args[1] ? level(args[1], scope) : HAND;
    return KEEPS.has(name) && args[0] ? level(args[0], scope) : HAND;
  }
  if (binding.kind === "import") {
    if (INFERS.has(binding.name)) return inferred(args[0], scope);
    return KEEPS.has(binding.name) && args[0] ? level(args[0], scope) : LOOSE;
  }
  if (binding.kind === "type parameter")
    return scope.isGeneric || scope.seen.size > 0 || comesWithSchema(name, binding.node, module) ? LOOSE : HAND;
  if (scope.seen.has(binding.node)) return OPEN;
  const inner = { ...scope, module, seen: new Set([...scope.seen, binding.node]) };
  const given = binding.node.typeParameters ? args.map((arg) => level(arg, scope)) : [];
  if (binding.node.type === "TSTypeAliasDeclaration")
    return worst([...given, level(binding.node.typeAnnotation, inner)]);
  if (binding.node.type !== "TSInterfaceDeclaration") return HAND;
  const bases = binding.node.extends.map(({ expression, typeArguments }) =>
    reference({ typeName: qualified(expression), typeArguments, parent: binding.node, type: "TSTypeReference" }, inner),
  );
  return worst([...given, ...bases, members(binding.node.body.body, inner)]);
}

const qualified = (node) =>
  node.type === "MemberExpression" ? { type: "TSQualifiedName", left: node.object, right: node.property } : node;

function level(node, scope) {
  const inner = (part) => level(part, scope);
  if (CLAIMS_NOTHING.has(node.type)) return OPEN;
  if (node.type === "TSAnyKeyword" || node.type === "TSTypeQuery") return LOOSE;
  if (node.type === "TSParenthesizedType" || node.type === "TSTypeOperator") return inner(node.typeAnnotation);
  if (node.type === "TSArrayType") return inner(node.elementType);
  if (node.type === "TSIndexedAccessType") return inner(node.objectType);
  if (node.type === "TSUnionType" || node.type === "TSIntersectionType") return worst(node.types.map(inner));
  if (node.type === "TSTypeLiteral") return members(node.members, scope);
  return node.type === "TSTypeReference" ? reference(node, scope) : HAND;
}

export const isHandTyped = (node, module, isGeneric = false) =>
  level(node, { module, isGeneric, seen: new Set() }) === HAND;

export const claimsNothing = (node, module) => level(node, { module, isGeneric: false, seen: new Set() }) === OPEN;
