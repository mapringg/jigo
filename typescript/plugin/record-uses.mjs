import { FUNCTIONS, bare, memberName } from "../../core/source.mjs";
import { functionOf, resolve } from "./modules.mjs";
import { checks, isHollow, isSchema } from "./record-origin.mjs";
import { claimsNothing } from "./record-types.mjs";

const TRANSPARENT = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "ParenthesizedExpression",
  "ChainExpression",
]);
const ASKS = new Set([
  "UnaryExpression",
  "BinaryExpression",
  "IfStatement",
  "WhileStatement",
  "DoWhileStatement",
  "ExpressionStatement",
  "TSTypeQuery",
]);
const CURSOR_ENDS = new Set(["close", "hasNext", "count", "explain", "bufferedCount"]);
const TESTS = new Set(["some", "every", "forEach", "findIndex", "findLastIndex"]);
const PICKS = new Set(["find", "findLast", "at", "pop", "shift"]);
const REORDERS = new Set(["filter", "slice", "toSorted", "sort", "toReversed", "reverse", "concat", "values"]);
const MAPS = new Set(["map", "flatMap"]);
const RECORD = { shape: "record" };
const FIELD = { shape: "field" };
const listOf = (of) => ({ shape: "list", of });
const later = (value) => ({ ...value, pending: true });

function settled(value) {
  if (!value.pending && !value.inner) return value;
  return { ...value, pending: false, ...(value.inner && { inner: settled(value.inner) }) };
}

function onlyIds(input, module, seen = new Set()) {
  const node = bare(input);
  if (node?.type === "Identifier") {
    const { binding, module: home } = resolve(node.name, node, module) ?? {};
    if (binding?.kind !== "variable" || binding.key !== null || seen.has(binding.node)) return null;
    return onlyIds(binding.node.init, home, new Set([...seen, binding.node]));
  }
  if (node?.type !== "ObjectExpression") return null;
  let answer = null;
  for (const item of node.properties) {
    if (item.type === "SpreadElement") answer = onlyIds(item.argument, module, seen) ?? answer;
    else if (!item.computed && (item.key.name ?? item.key.value) === "projection")
      answer = isIdOnly(item.value, module);
  }
  return answer;
}

function isIdOnly(input, module) {
  const node = bare(input);
  if (node?.type === "Identifier") {
    const { binding, module: home } = resolve(node.name, node, module) ?? {};
    return binding?.kind === "variable" && binding.key === null && isIdOnly(binding.node.init, home);
  }
  return (
    node?.type === "ObjectExpression" &&
    node.properties.length === 1 &&
    (node.properties[0].key?.name ?? node.properties[0].key?.value) === "_id" &&
    [1, true].includes(bare(node.properties[0].value).value)
  );
}

function reads(call, module) {
  const name = memberName(bare(call.callee));
  const options = name === "findOneAndUpdate" || name === "findOneAndReplace" ? 2 : 1;
  const isId = name !== "aggregate" && onlyIds(call.arguments[options], module) === true;
  const record = isId ? { ...RECORD, isId } : RECORD;
  if (name === "distinct") return later(listOf(call.arguments[0]?.value === "_id" ? { ...RECORD, isId: true } : FIELD));
  return name === "find" || name === "aggregate" ? { shape: "cursor", of: record } : later(record);
}

const isIds = (value) => value.isId === true || (value.of !== undefined && isIds(value.of));

function parameterType(callee, index, module) {
  const node = bare(callee);
  if (node.type !== "Identifier") return FUNCTIONS.has(node.type) ? annotation(node.params, index) : null;
  const found = resolve(node.name, node, module);
  if (!found) return null;
  const fn = functionOf(found);
  if (fn) return isHollow(fn.body, found.module) ? null : annotation(fn.params, index, found.module);
  const type = found.binding.id?.typeAnnotation?.typeAnnotation;
  return type?.type === "TSFunctionType" ? annotation(type.params, index, found.module) : null;
}

function annotation(params, index, module) {
  const param = params[Math.min(index, params.length - 1)];
  const type = (param?.left ?? param)?.typeAnnotation?.typeAnnotation;
  return type ? { type, module } : null;
}

function takesUnknown(callee, index, module) {
  const found = parameterType(callee, index, module);
  return found !== null && claimsNothing(found.type, found.module ?? module);
}

export function usesUnchecked(read, context, module) {
  const seen = new Set();

  const isInsideCheck = (from) => {
    for (let node = from; node.parent; node = node.parent) {
      const { parent } = node;
      if (parent.type === "CallExpression" && parent.callee !== node && checks(parent, module)) return true;
      if (FUNCTIONS.has(parent.type) || parent.type.endsWith("Statement") || parent.type === "VariableDeclarator")
        return false;
    }
    return false;
  };

  const references = (id, value, owner) => {
    const variable = context.sourceCode.getDeclaredVariables(owner).find(({ name }) => name === id.name);
    if (!variable || seen.has(variable)) return false;
    seen.add(variable);
    return variable.references
      .filter((reference) => reference.isRead())
      .some(({ identifier }) => use(identifier, value));
  };

  const pattern = (node, value, owner) => {
    if (!node) return false;
    if (node.type === "Identifier") return references(node, value, owner);
    if (node.type === "AssignmentPattern") return pattern(node.left, value, owner);
    if (node.type === "ArrayPattern")
      return node.elements.some((item, index) => {
        if (item?.type === "RestElement") return pattern(item.argument, value, owner);
        if (value.shape === "tuple") return index === value.index && pattern(item, value.inner, owner);
        return pattern(item, value.of ?? FIELD, owner);
      });
    if (node.type !== "ObjectPattern") return true;
    return node.properties.some((item) => {
      if (item.type === "RestElement") return pattern(item.argument, value, owner);
      const part = partOf(value, item.computed ? null : (item.key.name ?? item.key.value));
      return part !== null && pattern(item.value, part, owner);
    });
  };

  const partOf = (value, name) => {
    if (value.shape === "settled") return name === "value" ? value.inner : null;
    if (value.shape === "record" && name === "_id") return null;
    return value.shape === "list" && name === "length" ? null : FIELD;
  };

  const callback = (input, positions, value) => {
    const fn = bare(input);
    if (!fn) return false;
    if (FUNCTIONS.has(fn.type)) return positions.some((index) => pattern(fn.params[index], value, fn));
    if (fn.name === "Boolean" || isIds(value)) return false;
    if (fn.type === "MemberExpression" && isSchema(fn.object, module)) return isHollow(fn.object, module);
    return !takesUnknown(fn, positions[0], module);
  };

  const promised = (name, call, value) => {
    if (name !== "then") return use(call, value);
    const [then] = call.arguments;
    return callback(then, [0], settled(value));
  };

  const onCursor = (name, call, value) => {
    if (CURSOR_ENDS.has(name)) return false;
    if (name === "toArray") return use(call, later(listOf(value.of)));
    if (name === "next" || name === "tryNext") return use(call, later(value.of));
    if (name === "map" || name === "forEach") return callback(call.arguments[0], [0], value.of);
    const isId = name === "project" && isIdOnly(call.arguments[0], module);
    return use(call, isId ? { ...value, of: { ...value.of, isId } } : value);
  };

  const onList = (name, call, value) => {
    const [fn] = call.arguments;
    if (TESTS.has(name) || MAPS.has(name)) return callback(fn, [0], value.of);
    if (name === "reduce") return callback(fn, [1], value.of);
    if (PICKS.has(name)) return callback(name === "at" ? null : fn, [0], value.of) || use(call, value.of);
    if (REORDERS.has(name)) {
      const isCallback = name === "filter" || /sort/i.test(name);
      return (isCallback && callback(fn, [0, 1].slice(0, name === "filter" ? 1 : 2), value.of)) || use(call, value);
    }
    if (name === "flat") return use(call, value.of.shape === "list" ? value.of : value);
    return name !== "includes";
  };

  const member = (node, value) => {
    const name = memberName(node);
    const call = node.parent.type === "CallExpression" && node.parent.callee === node ? node.parent : null;
    if (value.pending) return call === null || promised(name, call, value);
    if (value.shape === "cursor") return call === null || onCursor(name, call, value);
    if (value.shape === "tuple") return node.property.value !== value.index ? call !== null : use(node, value.inner);
    if (value.shape === "list" && call) return onList(name, call, value);
    if (value.shape === "list" && node.computed) return use(node, value.of);
    const part = partOf(value, name);
    return part !== null && use(node, part);
  };

  const gathered = (name, value) => {
    if (name === "race" || name === "any") return value.inner ?? value.of ?? value;
    if (name !== "allSettled") return value;
    const wrap = (inner) => ({ shape: "settled", inner: settled(inner) });
    return value.inner ? { ...value, inner: wrap(value.inner) } : { ...value, of: wrap(value.of ?? value) };
  };

  const argument = (call, node, value) => {
    const callee = bare(call.callee);
    if (callee.type === "MemberExpression" && callee.object.name === "Promise")
      return use(call, later(gathered(memberName(callee), value)));
    if (callee.name === "Boolean") return false;
    const others = call.arguments.filter((other) => other !== node);
    if (others.some((other) => isSchema(other, module) && !isHollow(other, module))) return false;
    if (takesUnknown(callee, call.arguments.indexOf(node), module)) return false;
    if (value.pending || value.inner?.pending) return use(call, later(value));
    return !isIds(value);
  };

  const leaves = (fn, value) => {
    let node = fn;
    while (TRANSPARENT.has(node.parent.type)) node = node.parent;
    const { parent } = node;
    if (parent.type === "CallExpression" && parent.callee === node) return use(parent, value);
    if (parent.type === "CallExpression") {
      const name = memberName(bare(parent.callee));
      if (name === "flatMap") return use(parent, value.shape === "list" ? value : listOf(value));
      if (name === "map") return use(parent, { ...listOf(settled(value)), pending: value.pending });
      if (TESTS.has(name) || PICKS.has(name) || REORDERS.has(name)) return false;
      return use(parent, name === "then" ? value : later(value));
    }
    if (isIds(value)) return false;
    const owner = fn.type === "FunctionDeclaration" ? fn : parent;
    if (owner.type !== "FunctionDeclaration" && owner.type !== "VariableDeclarator") return true;
    const statement = owner === fn ? parent : owner.parent.parent;
    if (statement.type.startsWith("Export") || seen.has(owner)) return statement.type.startsWith("Export");
    seen.add(owner);
    return context.sourceCode
      .getDeclaredVariables(owner)
      .filter(({ name }) => name === owner.id.name)
      .flatMap((variable) => variable.references.filter((reference) => reference.isRead()))
      .some(({ identifier }) => {
        const user = identifier.parent;
        if (user.type === "TSTypeQuery") return false;
        return user.type !== "CallExpression" || use(user, user.callee === identifier ? value : later(value));
      });
  };

  const returnedFrom = (from, value) => {
    let fn = from;
    while (!FUNCTIONS.has(fn.type)) fn = fn.parent;
    return leaves(fn, fn.async ? later(value) : value);
  };

  const use = (node, value) => {
    const { parent } = node;
    if (isInsideCheck(node)) return false;
    if (TRANSPARENT.has(parent.type)) return use(parent, value);
    if (parent.type === "AwaitExpression") return use(parent, settled(value));
    if (parent.type === "VariableDeclarator") return pattern(parent.id, value, parent);
    if (parent.type === "ReturnStatement" || parent.type === "ArrowFunctionExpression")
      return returnedFrom(parent, value);
    if (parent.type === "ConditionalExpression") return parent.test === node ? isField(value) : use(parent, value);
    if (parent.type === "LogicalExpression")
      return parent.left === node && parent.operator === "&&" ? isField(value) : use(parent, value);
    if (ASKS.has(parent.type)) return parent.type !== "ExpressionStatement" && isField(value);
    if (parent.type === "CallExpression" && parent.callee !== node) return argument(parent, node, value);
    if (parent.type === "MemberExpression") return parent.object === node && (isField(value) || member(parent, value));
    if (parent.type === "ArrayExpression") {
      const index = parent.elements.indexOf(node);
      return use(parent, value.pending ? { shape: "tuple", index, inner: value } : listOf(value));
    }
    if (parent.type === "SpreadElement") {
      if (parent.parent.type === "ArrayExpression") return use(parent.parent, value);
      return parent.parent.type !== "ObjectExpression" || use(parent.parent, value);
    }
    if (parent.type === "ForOfStatement")
      return pattern(parent.left.declarations?.[0].id, value.of ?? FIELD, parent.left.declarations?.[0]);
    if (parent.type === "AssignmentExpression") return assigned(parent, value);
    return !isIds(value);
  };

  const isField = (value) => value.shape === "field";

  const assigned = ({ left }, value) => {
    if (left.type !== "Identifier") return !isIds(value);
    const { binding } = resolve(left.name, left, module) ?? {};
    return binding?.kind !== "variable" || pattern(binding.id, value, binding.node);
  };

  return use(read, reads(read, module));
}
