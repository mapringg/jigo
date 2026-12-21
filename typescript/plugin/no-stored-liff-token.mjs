import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { locate } from "./paths.mjs";

const STORAGE = new Set(["localStorage", "sessionStorage"]);
const VIA = new Set(["window", "globalThis", "self"]);
const AUTH = new Set(["auth", "oauth", "authn", "authorization", "bearer"]);
const SKIP = new Set(["parent", "loc", "range", "start", "end"]);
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

function storageObject(node) {
  if (node.type === "Identifier") return STORAGE.has(node.name);
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.object.type === "Identifier" &&
    VIA.has(node.object.name) &&
    STORAGE.has(node.property.name)
  );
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

    function resolve(node) {
      for (let scope = context.sourceCode.getScope(node); scope; scope = scope.upper) {
        const variable = scope.set.get(node.name);
        if (!variable) continue;
        const def = variable.defs.length === 1 ? variable.defs[0].node : null;
        return def?.type === "VariableDeclarator" && def.id.type === "Identifier" ? def.init : null;
      }
      return null;
    }

    function walk(node, test, seen = new Set()) {
      if (!node || typeof node !== "object" || seen.has(node)) return false;
      seen.add(node);
      if (Array.isArray(node)) return node.some((item) => walk(item, test, seen));
      if (node.type === "Identifier") return test(node) || walk(resolve(node), test, seen);
      if (typeof node.type !== "string") return test(node);
      return test(node) || Object.entries(node).some(([key, value]) => !SKIP.has(key) && walk(value, test, seen));
    }

    const mentionsToken = (node) =>
      walk(node, (item) => {
        if (item.type === "Identifier") return !STORAGE.has(item.name) && tokenWord(item.name);
        if (item.type === "Literal") return typeof item.value === "string" && tokenWord(item.value);
        if (item.type === "TemplateElement") return tokenWord(item.value.raw);
        return false;
      });

    const mentionsStorage = (node) => walk(node, (item) => item.type === "Identifier" && STORAGE.has(item.name));

    const methodName = (callee) =>
      callee.computed ? (callee.property.type === "Literal" ? callee.property.value : null) : callee.property.name;

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type === "MemberExpression" && methodName(callee) === "setItem")
          pending.push({ node, receiver: callee.object, parts: node.arguments.slice(0, 2) });
      },
      AssignmentExpression(node) {
        const left = node.left;
        if (left.type !== "MemberExpression" || !storageObject(left.object)) return;
        pending.push({
          node,
          receiver: left.object,
          parts: [left.computed ? left.property : { type: "Literal", value: left.property.name }, node.right],
        });
      },
      "Program:exit"() {
        for (const { node, receiver, parts } of pending)
          if (mentionsStorage(receiver) && mentionsToken(parts)) context.report({ node, message });
      },
    };
  },
};
