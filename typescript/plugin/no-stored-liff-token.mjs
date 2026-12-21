import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { locate } from "./paths.mjs";

const STORAGE = new Set(["localStorage", "sessionStorage"]);
const AUTH = new Set(["auth", "oauth", "authn", "authorization", "bearer"]);
const SKIP = new Set(["parent", "loc", "range", "start", "end"]);
const TS_WRAPPERS = new Set(["TSAsExpression", "TSSatisfiesExpression", "TSNonNullExpression"]);
const FUNCTIONS = new Set(["ArrowFunctionExpression", "FunctionExpression", "FunctionDeclaration"]);
const COMPARE = new Set(["==", "!=", "===", "!==", "<", ">", "<=", ">=", "in", "instanceof"]);
const apps = new Map();

function usesLiff(root, base) {
  const path = join(root, base ?? "", "package.json");
  if (apps.has(path)) return apps.get(path);
  let manifest = {};
  try {
    manifest = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
  } catch {}
  const liff = Boolean({ ...manifest.dependencies, ...manifest.devDependencies }["@line/liff"]);
  apps.set(path, liff);
  return liff;
}

function tokenWord(text) {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => /token|jwt|session/.test(word) || AUTH.has(word));
}

const message =
  "Keep the LIFF token in memory, such as a module variable or the query cache, because browser storage outlives the session and any script on the page can read it.";

export default {
  meta: {
    type: "problem",
    docs: {
      description:
        "Keep the LIFF token in memory, because browser storage outlives the session and any script on the page can read it.",
    },
  },
  create(context) {
    const where = locate(context.filename);
    if (!where || !usesLiff(where.root, where.base)) return {};
    const pending = [];

    function lookup(node) {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable;
      }
      return null;
    }

    function resolve(node) {
      const def = lookup(node)?.defs;
      const declarator = def?.length === 1 ? def[0].node : null;
      return declarator?.type === "VariableDeclarator" && declarator.id.type === "Identifier" ? declarator.init : null;
    }

    const isGlobal = (node) => !(lookup(node)?.defs.length > 0);

    const staticName = (node, computed) =>
      computed ? (node.type === "Literal" ? node.value : null) : (node.name ?? node.value);

    function pick(node, name) {
      let init = node;
      while (TS_WRAPPERS.has(init?.type)) init = init.expression;
      if (init?.type !== "ObjectExpression") return undefined;
      const property = init.properties.find(
        (item) => item.type === "Property" && staticName(item.key, item.computed) === name,
      );
      return property ? property.value : null;
    }

    function returned(fn) {
      if (fn.body.type !== "BlockStatement") return [fn.body];
      const found = [];
      const visit = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) return node.forEach(visit);
        if (typeof node.type !== "string" || FUNCTIONS.has(node.type)) return;
        if (node.type === "ReturnStatement") found.push(node.argument);
        for (const [key, value] of Object.entries(node)) if (!SKIP.has(key)) visit(value);
      };
      visit(fn.body);
      return found;
    }

    const named = (node) => ({ type: "Literal", value: node.name ?? node.value });

    function walk(node, test, seen = new Set(), callsOnly = false) {
      if (!node || typeof node !== "object" || seen.has(node)) return false;
      seen.add(node);
      if (Array.isArray(node)) return node.some((item) => walk(item, test, seen, callsOnly));
      if (typeof node.type !== "string") return false;
      if (node.type === "Identifier") return test(node) || walk(resolve(node), test, seen, callsOnly);
      if (node.type === "UnaryExpression" && node.operator !== "-" && node.operator !== "+") return false;
      if (node.type === "BinaryExpression" && COMPARE.has(node.operator)) return false;
      if (callsOnly && FUNCTIONS.has(node.type)) return walk(returned(node), test, seen, true);
      if (node.type === "AwaitExpression") return walk(node.argument, test, seen, true);
      if (node.type === "ConditionalExpression")
        return walk(node.consequent, test, seen, callsOnly) || walk(node.alternate, test, seen, callsOnly);
      if (node.type === "CallExpression") {
        if (node.callee.type === "Identifier" && node.callee.name === "Boolean" && isGlobal(node.callee)) return false;
        if (callsOnly) return walk(node.callee, test, seen, callsOnly);
      }
      if (node.type === "Property")
        return (
          (node.computed ? walk(node.key, test, seen, callsOnly) : test(named(node.key))) ||
          walk(node.value, test, seen, callsOnly)
        );
      if (node.type === "MemberExpression") {
        const property = node.computed ? walk(node.property, test, seen, callsOnly) : test(named(node.property));
        const name = staticName(node.property, node.computed);
        const picked = node.object.type === "Identifier" ? pick(resolve(node.object), name) : undefined;
        if (picked !== undefined) return property || test(node.object) || walk(picked, test, seen, callsOnly);
        return property || walk(node.object, test, seen, callsOnly);
      }
      return (
        test(node) || Object.entries(node).some(([key, value]) => !SKIP.has(key) && walk(value, test, seen, callsOnly))
      );
    }

    const mentionsToken = (node) =>
      walk(node, (item) => {
        if (item.type === "Identifier") return !STORAGE.has(item.name) && tokenWord(item.name);
        if (item.type === "Literal")
          return typeof item.value === "string" && !STORAGE.has(item.value) && tokenWord(item.value);
        if (item.type === "TemplateElement") return tokenWord(item.value.raw);
        return false;
      });

    const mentionsStorage = (node) =>
      walk(
        node,
        (item) =>
          item.type === "Identifier"
            ? STORAGE.has(item.name) && isGlobal(item)
            : item.type === "Literal" && STORAGE.has(item.value),
        new Set(),
        true,
      );

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === "MemberExpression" && staticName(callee.property, callee.computed) === "setItem")
          pending.push({ node, receiver: callee.object, parts: node.arguments.slice(0, 2) });
      },
      AssignmentExpression(node) {
        const left = node.left;
        if (left.type !== "MemberExpression") return;
        pending.push({
          node,
          receiver: left.object,
          parts: [left.computed ? left.property : named(left.property), node.right],
        });
      },
      "Program:exit"() {
        for (const { node, receiver, parts } of pending)
          if (mentionsStorage(receiver) && mentionsToken(parts)) context.report({ node, message });
      },
    };
  },
};
