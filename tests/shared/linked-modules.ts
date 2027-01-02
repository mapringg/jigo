import { mkdirSync, readdirSync, symlinkSync } from "node:fs";
import path from "node:path";

const MODULES = path.join(import.meta.dirname, "../../node_modules");

export function linkModules(cwd: string) {
  const own = path.join(cwd, "node_modules");
  mkdirSync(own);
  for (const name of readdirSync(MODULES)) {
    if (!name.startsWith(".") || name === ".bin") {
      symlinkSync(path.join(MODULES, name), path.join(own, name));
    }
  }
}
