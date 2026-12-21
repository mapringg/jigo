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
const pass = () => {
  process.stdout.write(text.stdout);
  process.stderr.write(text.stderr);
  process.exit(text.status ?? 3);
};
if (text.status !== 1) pass();
let report;
try {
  report = JSON.parse(check("--json").stdout);
} catch {
  pass();
}
const undeclared = (report.weakenings ?? []).filter((item) => !item.declared);
const accepted = undeclared.filter((item) => item.what === "rule deleted" && RETIRED.has(item.rule_id));
if (accepted.length === 0) pass();
const escape = (id) => id.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
const deletion = new RegExp(
  `(?:^|[\\s:])(?:${accepted.map((item) => escape(item.rule_id)).join("|")}) rule deleted without a recorded reason`,
);
const keep = (output) =>
  output
    .split("\n")
    .filter((line) => !deletion.test(line))
    .join("\n");
process.stdout.write(keep(text.stdout));
process.stderr.write(keep(text.stderr));
for (const item of accepted)
  console.log(`jigo: accepted the deletion of ${item.rule_id}; ${RETIRED.get(item.rule_id)}`);
const left = undeclared.length - accepted.length;
if (left > 0)
  console.log(`jigo: ${left} undeclared weakening${left === 1 ? "" : "s"} left after the checks jigo retired.`);
process.exit((report.summary?.enforce ?? 1) > 0 || left > 0 ? 1 : 0);
