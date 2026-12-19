import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listFiles } from "./files.mjs";

const BUDGETS = [
  { pattern: /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/, bytes: 1000 },
  { pattern: /(?:^|\/)skills\/[^/]+\/.+\.md$/, bytes: 6000 },
];
const GENERATED = /^<!-- BEGIN:([\w-]+) -->[ \t]*$[\s\S]*?^<!-- END:\1 -->[ \t]*$/gm;

export function overBudget(root) {
  const found = [];
  for (const file of listFiles(root)) {
    const budget = !file.startsWith("vendor/") && BUDGETS.find(({ pattern }) => pattern.test(file));
    if (!budget) continue;
    const size = Buffer.byteLength(readFileSync(join(root, file), "utf8").replaceAll(GENERATED, ""));
    if (size > budget.bytes) found.push(`${file}: ${size} bytes, over the ${budget.bytes}-byte budget.`);
  }
  return found;
}
