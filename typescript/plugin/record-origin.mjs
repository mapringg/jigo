import { FUNCTIONS, bare, memberName, returned, walk } from "../../core/source.mjs";
import { functionOf, moduleFile, loadModule, lookupType, resolve } from "./modules.mjs";
import { isTestFile } from "./paths.mjs";

const CHECKS = new Set(["parse", "safeParse", "parseAsync", "safeParseAsync", "decode", "safeDecode"]);
const NOT_SCHEMAS = new Set(["JSON", "Date", "Number", "URL", "path", "qs", "YAML"]);
const NAMES_SCHEMA = /schema|zod/i;
const ZOD = /^zod(?:\/|$)/;
const DEEPEST = 20;

export const RAW = "raw";
export const CHECKED = "checked";

const nameOf = (node) => (node?.type === "TSQualifiedName" ? node.right.name : node?.name);

export function mentionsSchema(root) {
  let isFound = false;
  walk(root, (node) => {
    if (node.type === "Identifier" && NAMES_SCHEMA.test(node.name)) isFound = true;
  });
  return isFound;
}

const isCheck = (node) => node.type === "CallExpression" && CHECKS.has(memberName(bare(node.callee)));

function hasCheck(module) {
  const seen = new Set();
  const search = (current) => {
    if (seen.has(current)) return false;
    seen.add(current);
    let isFound = false;
    walk(current.program, (node) => {
      if (isCheck(node) && !NOT_SCHEMAS.has(bare(node.callee.object).name)) isFound = true;
    });
    if (isFound) return true;
    return current.program.body.some((node) => {
      if (node.type !== "ImportDeclaration" || node.importKind === "type") return false;
      const file = moduleFile(current.where, node.source.value);
      return file !== null && file.includes("/src/infra/") && search(loadModule(file));
    });
  };
  return search(module);
}

export const isHelperFile = ({ where }) =>
  where?.kind === "hono" && where.local.startsWith("src/infra/") && !isTestFile(`${where.root}/${where.rel}`);

export function isHelper(fn, name, module) {
  return name === "defineCollection" && isHelperFile(module) && fn.params.some(mentionsSchema) && hasCheck(module);
}

function schemaRoot(input) {
  let node = bare(input);
  while (node?.type === "CallExpression" || node?.type === "MemberExpression")
    node = bare(node.type === "CallExpression" ? node.callee : node.object);
  return node?.type === "Identifier" ? node : null;
}

export function isSchema(input, module, seen = new Set()) {
  const node = bare(input);
  if (node?.type === "MemberExpression" && NAMES_SCHEMA.test(memberName(node) ?? "")) return true;
  const root = schemaRoot(node);
  if (!root || seen.has(root)) return false;
  seen.add(root);
  if (NAMES_SCHEMA.test(root.name)) return true;
  const { binding, module: home } = resolve(root.name, root, module) ?? {};
  if (binding?.kind === "import") return ZOD.test(binding.source) && node !== root;
  return binding?.kind === "variable" && binding.key === null && isSchema(binding.node.init, home, seen);
}

const isConst = ({ typeAnnotation }) => nameOf(typeAnnotation?.typeName) === "const";

export function isHollow(input, module, seen = new Set()) {
  let isFound = false;
  if (!input || seen.has(input)) return false;
  seen.add(input);
  const node = bare(input);
  for (let layer = input; layer !== node; layer = layer.expression)
    if ((layer.type === "TSAsExpression" || layer.type === "TSTypeAssertion") && !isConst(layer)) return true;
  if (node.type === "CallExpression" && memberName(bare(node.callee)) === "any") return true;
  walk(node, (part, ancestors) => {
    if (isFound || ancestors.some(({ type }) => FUNCTIONS.has(type))) return;
    if (part.type === "CallExpression" && memberName(bare(part.callee)) === "custom" && part.arguments.length === 0)
      isFound = true;
    if (part.type !== "Identifier") return;
    const { binding, module: home } = resolve(part.name, node, module) ?? {};
    if (binding?.kind === "variable" && binding.key === null && isSchema(binding.node.init, home))
      isFound = isHollow(binding.node.init, home, seen);
  });
  return isFound;
}

export function checks(call, module) {
  if (!isCheck(call)) return false;
  const schema = bare(call.callee).object;
  return !NOT_SCHEMAS.has(bare(schema).name) && !isHollow(schema, module);
}

const DRIVER = /^mongodb(?:\/|$)/;

export function driverType(node) {
  const name = node?.type === "TSTypeReference" ? node.typeName : null;
  if (name?.type !== "Identifier") return null;
  const binding = lookupType(name.name, node);
  return binding?.kind === "import" && DRIVER.test(binding.source) ? binding.name : null;
}

function fromType(input, module, depth) {
  const type = input?.type === "TSTypeAnnotation" ? input.typeAnnotation : input;
  if (type?.type === "TSTypeQuery" && type.exprName.type === "Identifier")
    return named(type.exprName.name, type, module, depth);
  if (type?.type !== "TSTypeReference") return null;
  if (driverType(type) === "Collection") return RAW;
  const [inner] = type.typeArguments?.params ?? [];
  if (nameOf(type.typeName) === "ReturnType") return called(fromType(inner, module, depth), depth);
  return nameOf(type.typeName) === "Awaited" ? fromType(inner, module, depth) : null;
}

function called(value, depth) {
  if (value?.fn === undefined) return value;
  if (isHelper(value.fn, value.name, value.module)) return CHECKED;
  if (!value.fn.body) return null;
  for (const node of returned(value.fn)) {
    const found = origin(node, value.module, depth + 1);
    if (found) return found;
  }
  return null;
}

function property(value, name, depth) {
  const item = value?.object?.properties.find(
    (node) => node.type === "Property" && !node.computed && (node.key.name ?? node.key.value) === name,
  );
  return item ? origin(item.value, value.module, depth + 1) : null;
}

function named(name, from, module, depth) {
  const found = resolve(name, from, module);
  if (!found) return null;
  const { binding, module: home } = found;
  if (binding.kind === "import") return binding.name === "defineCollection" ? CHECKED : null;
  const fn = functionOf(found);
  if (fn) return { fn, name: binding.node.id.name, module: home };
  if (binding.kind === "value") return origin(binding.node, home, depth + 1);
  if (binding.key === false) return null;
  const annotated = binding.key === null ? fromType(binding.id?.typeAnnotation, home, depth) : null;
  if (annotated) return annotated;
  const init = binding.kind === "parameter" ? binding.node.right : binding.node.init;
  const value = init ? origin(init, home, depth + 1) : null;
  return binding.key === null ? value : property(value, binding.key, depth);
}

export function origin(input, module, depth = 0) {
  let node = bare(input);
  while (node?.type === "AwaitExpression") node = bare(node.argument);
  if (!node || depth > DEEPEST) return null;
  if (FUNCTIONS.has(node.type)) return { fn: node, module };
  if (node.type === "ObjectExpression") return { object: node, module };
  if (node.type === "Identifier") return named(node.name, node, module, depth);
  if (node.type === "MemberExpression")
    return property(origin(node.object, module, depth + 1), memberName(node), depth);
  if (node.type === "ConditionalExpression")
    return origin(node.consequent, module, depth + 1) ?? origin(node.alternate, module, depth + 1);
  if (node.type === "LogicalExpression")
    return origin(node.left, module, depth + 1) ?? origin(node.right, module, depth + 1);
  if (node.type !== "CallExpression") return null;
  const callee = bare(node.callee);
  if (memberName(callee) === "collection" && node.arguments.length > 0) return RAW;
  if (memberName(callee) === "assign" && callee.object.name === "Object")
    return origin(node.arguments[0], module, depth + 1);
  return called(origin(callee, module, depth + 1), depth);
}

export function collectionOf(call, module) {
  let value = origin(call, module);
  for (let depth = 0; value?.fn && depth < DEEPEST; depth += 1) value = called(value, depth);
  return value;
}
