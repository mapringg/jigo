#!/usr/bin/env node
import { overBudget } from "../budget.mjs";

const found = overBudget(process.cwd());
for (const line of found) console.error(line);
if (found.length > 0) {
  console.error("Cut what lint, types, tests or Ratchet checks already enforce, and keep the judgment calls.");
  process.exitCode = 1;
}
