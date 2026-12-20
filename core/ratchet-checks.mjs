import { readFileSync } from "node:fs";
import { join } from "node:path";

export const SKIPPABLE_PACK = "pack:jigo-checks";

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
    "pack:jigo-docs",
    ...(scripts?.lint && scripts.test ? [SKIPPABLE_PACK] : []),
    ...(scripts?.["test:navigation"] ? ["pack:jigo-navigation"] : []),
  ]);
}

export function declaredSkips(root) {
  const skips = manifest(root).jigo?.skipChecks;
  if (!skips || typeof skips !== "object" || Array.isArray(skips)) return new Map();
  return new Map(Object.entries(skips));
}

export function honouredSkips(root, skippable) {
  return new Set(
    [...declaredSkips(root)]
      .filter(([id, reason]) => skippable.has(id) && typeof reason === "string" && reason.trim() !== "")
      .map(([id]) => id),
  );
}
