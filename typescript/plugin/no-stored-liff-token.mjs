import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { globalReferences, locate } from "./paths.mjs";

const STORAGE = new Set(["localStorage", "sessionStorage", "indexedDB"]);
const VIA = new Set(["window", "globalThis", "self"]);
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

const message = "Keep the LIFF token in memory, such as a module variable or the query cache, not in browser storage.";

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
    return {
      MemberExpression(node) {
        if (
          !node.computed &&
          node.object.type === "Identifier" &&
          VIA.has(node.object.name) &&
          STORAGE.has(node.property.name)
        )
          context.report({ node, message });
      },
      "Program:exit"(program) {
        for (const reference of globalReferences(context, program, STORAGE))
          context.report({ node: reference.identifier, message });
      },
    };
  },
};
