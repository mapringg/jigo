import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

const JIGO = join(import.meta.dirname, "..");
const CHECKS = join(".ratchet", "checks.yaml");

export function manifest(root) {
  try {
    return JSON.parse(readFileSync(join(root, "package.json"), "utf8")) ?? {};
  } catch {
    return {};
  }
}

export function shippedPacks(root) {
  const { scripts } = manifest(root);
  return new Set([
    "pack:jigo-workflow",
    ...(scripts?.lint && scripts.test ? ["pack:jigo-checks"] : []),
    ...(scripts?.["test:navigation"] ? ["pack:jigo-navigation"] : []),
  ]);
}

function checksIn(path) {
  if (!existsSync(path)) return [];
  try {
    const checks = parse(readFileSync(path, "utf8"))?.checks;
    return Array.isArray(checks) ? checks.filter((check) => check && typeof check === "object") : [];
  } catch {
    return [];
  }
}

export function enforcedChecks(root) {
  const packs = shippedPacks(root);
  const own = checksIn(join(root, CHECKS));
  const ids = new Set(own.map(({ id }) => id));
  const shipped = checksIn(join(JIGO, CHECKS)).filter(({ id, from }) => packs.has(from?.source) && !ids.has(id));
  return [...own, ...shipped].filter(({ level }) => level === "enforce");
}
