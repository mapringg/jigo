import { FUNCTION, honoRule, property } from "./hono.mjs";

const STATUS = new Set(["json", "body"]);
const STREAMS = new Set(["streamSSE", "streamText", "stream"]);
const CHAIN = new Set([
  "get",
  "post",
  "patch",
  "delete",
  "put",
  "head",
  "options",
  "query",
  "on",
  "all",
  "route",
  "use",
  "notFound",
  "basePath",
]);
const HANDLERS = new Set(["defineHandler", "defineMiddleware", "createMiddleware", "respondWith"]);

function inStream(node) {
  for (let current = node.parent; current; current = current.parent)
    if (current.type === "CallExpression" && current.callee.type === "Identifier" && STREAMS.has(current.callee.name))
      return true;
  return false;
}

function contextIndex(fn) {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || !call.arguments.includes(fn)) return -1;
  if (property(call.callee.callee) === "defineHandler") return 0;
  const name = call.callee.type === "Identifier" ? call.callee.name : property(call.callee);
  if (name === "onError") return 1;
  return CHAIN.has(name) || HANDLERS.has(name) ? 0 : -1;
}

function isContext(node) {
  if (node?.type !== "Identifier") return false;
  for (let current = node.parent; current; current = current.parent) {
    if (!FUNCTION.has(current.type)) continue;
    const index = current.params.findIndex((param) => param.type === "Identifier" && param.name === node.name);
    if (index !== -1) return index === contextIndex(current);
  }
  return false;
}

export default honoRule(
  "Pass an explicit status to every response, because it keeps the typed client's status unions exact.",
  ({ report }) => ({
    CallExpression(node) {
      const method = property(node.callee);
      if (STATUS.has(method) && isContext(node.callee.object) && node.arguments.length < 2 && !inStream(node))
        report(node, `Pass the status explicitly: c.${method}(body, 200).`);
      if (method === "status" && isContext(node.callee.object))
        report(node, "Set the status in the answer: .respondWith((c, value) => c.json(value, 201)).");
    },
  }),
);
