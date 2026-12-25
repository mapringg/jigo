import { bare, walk } from "../../core/source.mjs";
import { FUNCTION, METHODS, contextName, handlerOf, property, routeRule } from "./hono.mjs";

const TEXT = new Set(["body", "text", "html", "newResponse"]);
const BUILDERS = new Set([...TEXT, "redirect", "notFound"]);
const JSON_MODULE = /^#\/lib\/json(?:\.ts)?$/;
const WRITES_JSON = /stringify|(?<!de)serializ|^(?:to|write|encode)\w*Json/i;
const MAKES_RESPONSE = /^(?:to[A-Z]\w*Response|proxy)$/;
const ANSWERS = /^(?:answer|stream)/;

const NAME_IT =
  "Name the schema of this answer in factory.defineHandler({ response }) and return the value; set another status with .respondWith((c, value) => c.json(value, 201)), and answer nothing with c.body(null, 204).";
const RENAME =
  "Name the schema of this answer in response and return the value, or, if this function builds the whole Response, start its name with answer, such as answerMcp(c).";
const BY_HAND =
  "Return the value and name its schema in response instead of writing JSON by hand; only text that is already JSON may go out with c.body().";
const AS_CHECKED = "Send the checked value as it is: .respondWith((c, value) => c.json(value, 201)).";

const isNamed = (node, name) => name !== null && node?.type === "Identifier" && node.name === name;
const isGlobalResponse = (node) => isNamed(node, "Response");

function isRequest(node, context) {
  if (isNamed(node, context)) return true;
  return ["req", "raw"].includes(property(node)) && isRequest(node.object, context);
}

const takesRequest = (call, context) => call.arguments.some((arg) => isRequest(arg, context));

function advice(input, context, locals) {
  const node = bare(input);
  if (node.type === "AwaitExpression") return advice(node.argument, context, locals);
  if (node.type === "Identifier" && locals.get(node.name)) return advice(locals.get(node.name), context, new Map());
  return node.type === "CallExpression" && takesRequest(node, context) ? RENAME : NAME_IT;
}

const checkedNames = (param) => {
  if (param?.type === "Identifier") return new Set([param.name]);
  if (param?.type !== "ObjectPattern") return new Set();
  return new Set(param.properties.flatMap(({ value }) => (value?.type === "Identifier" ? [value.name] : [])));
};

function isChecked(input, names) {
  let node = bare(input);
  while (node?.type === "MemberExpression") node = bare(node.object);
  return node?.type === "Identifier" && names.has(node.name);
}

function localsOf(fn) {
  const locals = new Map();
  walk(fn, (node) => {
    if (node.type === "VariableDeclarator" && node.id.type === "Identifier") locals.set(node.id.name, node.init);
  });
  return locals;
}

function isResponse(input, context, locals, seen = new Set()) {
  const node = bare(input);
  const inner = (part) => isResponse(part, context, locals, seen);
  if (node?.type === "AwaitExpression") return inner(node.argument);
  if (node?.type === "ConditionalExpression") return inner(node.consequent) && inner(node.alternate);
  if (node?.type === "LogicalExpression") return inner(node.left) && inner(node.right);
  if (node?.type === "NewExpression") return isGlobalResponse(node.callee);
  if (node?.type === "Identifier") {
    if (seen.has(node.name) || !locals.has(node.name)) return false;
    return isResponse(locals.get(node.name), context, locals, new Set([...seen, node.name]));
  }
  if (node?.type !== "CallExpression") return false;
  const callee = bare(node.callee);
  const name = callee.name ?? property(callee) ?? "";
  if (callee.type === "MemberExpression" && isGlobalResponse(callee.object)) return true;
  if (callee.type === "MemberExpression" && isNamed(callee.object, context)) return BUILDERS.has(name);
  return MAKES_RESPONSE.test(name) || (ANSWERS.test(name) && takesRequest(node, context));
}

function returned(fn) {
  if (fn.body.type !== "BlockStatement") return [fn.body];
  const found = [];
  walk(fn.body, (node, ancestors) => {
    if (node.type !== "ReturnStatement" || node.argument === null) return;
    if (!ancestors.some(({ type }) => FUNCTION.has(type) || type === "FunctionDeclaration")) found.push(node.argument);
  });
  return found;
}

function writesJson(input, locals, serializers) {
  let isFound = false;
  walk(input, (node) => {
    if (node.type === "Identifier" && locals.get(node.name) && locals.get(node.name) !== input)
      isFound ||= writesJson(locals.get(node.name), new Map(), serializers);
    if (node.type !== "CallExpression") return;
    const callee = bare(node.callee);
    if (property(callee) === "stringify" || serializers.has(callee.name)) isFound = true;
  });
  return isFound;
}

function byHand(fn, serializers) {
  const context = contextName(fn);
  const locals = localsOf(fn);
  const found = [];
  walk(fn, (node) => {
    const [body] = node.type === "NewExpression" || node.type === "CallExpression" ? node.arguments : [];
    const method = node.type === "CallExpression" ? property(bare(node.callee)) : null;
    const owner = method === null ? null : bare(node.callee).object;
    const isText =
      node.type === "NewExpression" ? isGlobalResponse(node.callee) : TEXT.has(method) && isNamed(owner, context);
    if (method === "json" && isGlobalResponse(owner)) found.push(node);
    else if (isText && body && body.type !== "SpreadElement" && writesJson(body, locals, serializers)) found.push(node);
  });
  return found;
}

function jsonCalls(fn) {
  const context = contextName(fn);
  const found = [];
  walk(fn, (node) => {
    if (node.type === "CallExpression" && property(node.callee) === "json" && isNamed(node.callee.object, context))
      found.push(node);
  });
  return found;
}

function problems(route, serializers) {
  const parts = [route.handler, route.respond].filter((part) => FUNCTION.has(part?.type));
  const written = parts.flatMap((part) => byHand(part, serializers));
  if (written.length > 0) return written.map((node) => [node, BY_HAND]);
  if (route.option("response")) {
    if (!FUNCTION.has(route.respond?.type)) return [];
    const names = checkedNames(route.respond.params[1]);
    walk(route.respond.body, ({ type, id, init }) => {
      if (type === "VariableDeclarator" && isChecked(init, names)) for (const name of checkedNames(id)) names.add(name);
    });
    return jsonCalls(route.respond)
      .filter(({ arguments: [body] }) => !isChecked(body, names))
      .map((node) => [node, AS_CHECKED]);
  }
  const answers = parts.flatMap(jsonCalls);
  if (answers.length > 0) return answers.map((node) => [node, NAME_IT]);
  if (!FUNCTION.has(route.handler?.type)) return [];
  const locals = localsOf(route.handler);
  const context = contextName(route.handler);
  return returned(route.handler)
    .filter((node) => !isResponse(node, context, locals))
    .map((node) => [node, advice(node, context, locals)]);
}

export default routeRule(
  "Name a response schema for each route that answers with data, because it stops fields that must not leave the API.",
  (node, method, { serializers, report }) => {
    const route = METHODS.has(method) ? handlerOf(node) : null;
    if (route) for (const [at, message] of problems(route, serializers)) report(at, message);
  },
  {
    app: true,
    extra: (scope) => {
      scope.serializers = new Set();
      return {
        ImportDeclaration(node) {
          if (!JSON_MODULE.test(node.source.value)) return;
          for (const { local } of node.specifiers) if (WRITES_JSON.test(local.name)) scope.serializers.add(local.name);
        },
      };
    },
  },
);
