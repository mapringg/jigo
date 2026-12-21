#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";

import { RETIRED } from "../ratchet-checks.mjs";

const [bin, base] = process.argv.slice(2);
if (!existsSync(".ratchet/checks.yaml")) {
  console.log("jigo: no .ratchet/checks.yaml, so no Ratchet rules to check.");
  process.exit(0);
}
const check = (...extra) => spawnSync(bin, ["check", "--ci", "--base", base, ...extra], { encoding: "utf8" });
const text = check("--color", "never");
process.stdout.write(text.stdout);
process.stderr.write(text.stderr);
if (text.status !== 1) process.exit(text.status ?? 3);
let report;
try {
  report = JSON.parse(check("--json").stdout);
} catch {
  process.exit(1);
}
const undeclared = (report.weakenings ?? []).filter((item) => !item.declared);
const retired = (item) => item.what === "rule deleted" && RETIRED.has(item.rule_id);
if ((report.summary?.enforce ?? 1) > 0 || undeclared.length === 0 || !undeclared.every(retired)) process.exit(1);
for (const item of undeclared)
  console.log(`jigo: accepted the deletion of ${item.rule_id}; ${RETIRED.get(item.rule_id)}`);
