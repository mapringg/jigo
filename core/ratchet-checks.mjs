import { readFileSync } from "node:fs";
import { join } from "node:path";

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
    ...(scripts?.lint && scripts.test ? ["pack:jigo-checks"] : []),
    ...(scripts?.["test:navigation"] ? ["pack:jigo-navigation"] : []),
  ]);
}
