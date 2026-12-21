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

function indexedDb(node) {
  if (node.type === "Identifier") return node.name === "indexedDB";
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.object.type === "Identifier" &&
    VIA.has(node.object.name) &&
    node.property.name === "indexedDB"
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
    const constants = new Map();
    const pending = [];

    function mentionsToken(node, seen = new Set()) {
      if (!node || typeof node !== "object" || seen.has(node)) return false;
      seen.add(node);
      if (Array.isArray(node)) return node.some((item) => mentionsToken(item, seen));
      if (node.type === "Identifier") {
        if (tokenWord(node.name)) return true;
        return constants.has(node.name) && mentionsToken(constants.get(node.name), seen);
      }
      if (node.type === "Literal") return typeof node.value === "string" && tokenWord(node.value);
      if (node.type === "TemplateElement") return tokenWord(node.value.raw);
      if (typeof node.type !== "string") return false;
      return Object.entries(node).some(([key, value]) => !SKIP.has(key) && mentionsToken(value, seen));
    }

    const flag = (node, parts) => pending.push({ node, parts });

    return {
      VariableDeclarator(node) {
        if (node.id.type === "Identifier" && node.init) constants.set(node.id.name, node.init);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.property.name === "setItem") flag(node, node.arguments.slice(0, 2));
        else if (callee.property.name === "open" && indexedDb(callee.object)) flag(node, node.arguments.slice(0, 1));
      },
      AssignmentExpression(node) {
        const left = node.left;
        if (left.type !== "MemberExpression" || !storageObject(left.object)) return;
        flag(node, [left.computed ? left.property : { type: "Literal", value: left.property.name }, node.right]);
      },
      "Program:exit"() {
        for (const { node, parts } of pending) if (mentionsToken(parts)) context.report({ node, message });
      },
    };
  },
};
