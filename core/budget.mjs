import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { listFiles } from "./files.mjs";
import { PARITY_SKILL, SKILLS } from "./skills.mjs";

const BUDGETS = [
  { pattern: /(?:^|\/)(?:AGENTS|CLAUDE)\.md$/, bytes: 1000 },
  { pattern: /(?:^|\/)skills\/(?:[^/]+\/)?[^/]+\.md$|(?:^|\/)skills\/.+\/SKILL\.md$/, bytes: 6000 },
];
const GENERATED = /^<!-- BEGIN:([\w-]+) -->[ \t]*$[\s\S]*?^<!-- END:\1 -->[ \t]*$/gm;

function installedSkills(root) {
  const files = [];
  for (const name of [...SKILLS, PARITY_SKILL]) {
    const dir = join(root, ".claude", "skills", name);
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true }))
      if (entry.isFile()) files.push(relative(root, join(entry.parentPath, entry.name)).split("\\").join("/"));
  }
  return files;
}

export function overBudget(root) {
  const found = [];
  for (const file of new Set([...listFiles(root), ...installedSkills(root)].sort())) {
    const budget = !file.startsWith("vendor/") && BUDGETS.find(({ pattern }) => pattern.test(file));
    if (!budget) continue;
    const size = Buffer.byteLength(readFileSync(join(root, file), "utf8").replaceAll(GENERATED, ""));
    if (size > budget.bytes) found.push(`${file}: ${size} bytes, over the ${budget.bytes}-byte budget.`);
  }
  return found;
}
