#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { LINT_LAYERS, compile, layerSource } from "../configs.mjs";

const root = join(import.meta.dirname, "..", "..");
const paths = [];
for (const layer of LINT_LAYERS) {
  const path = join(root, layer, "oxlint.json");
  writeFileSync(path, `${JSON.stringify(compile(layerSource(layer)), null, 2)}\n`);
  paths.push(path);
}
execFileSync(join(root, "node_modules", ".bin", "oxfmt"), paths, { cwd: root, stdio: "inherit" });
