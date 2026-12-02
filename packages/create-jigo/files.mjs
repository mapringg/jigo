import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const YAML = { flowCollectionPadding: false, lineWidth: 0 };

export function read(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

export function write(path, text) {
  if (read(path) === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}
