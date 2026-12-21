import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { locate } from "./paths.mjs";

const STORAGE = new Set(["localStorage", "sessionStorage"]);
const VIA = new Set(["window", "globalThis", "self"]);
const GETTERS = new Set(["getAccessToken", "getIDToken"]);
const WORDS = new Set(["token", "jwt", "session", "sessionid", "auth", "oauth", "authorization", "bearer"]);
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

const tokenText = (text) =>
  text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => WORDS.has(word) || /^(access|id|refresh|session|auth)token$/.test(word));

function keyText(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral") return node.quasis.map((quasi) => quasi.value.raw).join(" ");
  return "";
}

const WRAPPERS = new Set(["TSNonNullExpression", "TSAsExpression", "ChainExpression"]);

function branches(node) {
  if (node.type === "LogicalExpression" && (node.operator === "??" || node.operator === "||"))
    return [...branches(node.left), ...branches(node.right)];
  if (WRAPPERS.has(node.type)) return branches(node.expression);
  return [node];
}

function isGetterCall(node) {
  return branches(node).some((call) => {
    if (call.type !== "CallExpression") return false;
    const callee = call.callee;
    if (callee.type === "Identifier") return GETTERS.has(callee.name);
    return callee.type === "MemberExpression" && !callee.computed && GETTERS.has(callee.property.name);
  });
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

    function binding(node) {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (variable) return variable;
      }
      return null;
    }

    const isGlobal = (node) => !(binding(node)?.defs.length > 0);

    function isStorage(node) {
      if (node.type === "Identifier") return STORAGE.has(node.name) && isGlobal(node);
      return (
        node.type === "MemberExpression" &&
        !node.computed &&
        node.object.type === "Identifier" &&
        VIA.has(node.object.name) &&
        isGlobal(node.object) &&
        STORAGE.has(node.property.name)
      );
    }

    function isDeclaredToken(node) {
      if (node.type !== "Identifier") return false;
      const defs = binding(node)?.defs;
      const declarator = defs?.length === 1 ? defs[0].node : null;
      return declarator?.type === "VariableDeclarator" && Boolean(declarator.init) && isGetterCall(declarator.init);
    }

    const isToken = (node) => Boolean(node) && (isGetterCall(node) || branches(node).some(isDeclaredToken));

    const check = (node, key, value) => {
      if (tokenText(keyText(key)) || isToken(value)) context.report({ node, message });
    };

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.name === "setItem" &&
          isStorage(callee.object)
        )
          check(node, node.arguments[0], node.arguments[1]);
      },
      AssignmentExpression(node) {
        const left = node.left;
        if (left.type !== "MemberExpression" || !isStorage(left.object)) return;
        check(node, left.computed ? left.property : { type: "Literal", value: left.property.name }, node.right);
      },
    };
  },
};
