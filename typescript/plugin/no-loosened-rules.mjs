import { readFileSync } from "node:fs";
import { join } from "node:path";

import { listFiles } from "../../core/files.mjs";
import { addFindings, cachedScan, repoRule } from "./paths.mjs";

const CODE = /\.[cm]?[jt]sx?$/;
const CONFIG = /(?:^|\/)\.?oxlintrc\.jsonc?$/;

function shadcnRules(rules) {
  return Object.entries(rules ?? {}).filter(([name]) => name.startsWith("shadcn/"));
}

function configProblems(config) {
  const found = [];
  if (config.settings?.shadcn !== undefined)
    found.push("Delete settings.shadcn and import components from #/components/ui as jigo expects.");
  for (const [name, value] of shadcnRules(config.rules)) {
    if (value !== "off")
      found.push(
        `Delete the ${name} setting and fix the code with a variant, size, margin or a new component variant.`,
      );
  }
  for (const override of config.overrides ?? []) {
    for (const [name] of shadcnRules(override.rules))
      found.push(`Delete the ${name} override and fix those files, or change jigo.`);
  }
  return found;
}

function scan(root) {
  const files = listFiles(root);
  const lintable = files.filter((rel) => CODE.test(rel));
  const findings = new Map();
  for (const rel of files.filter((file) => CONFIG.test(file))) {
    let config;
    try {
      config = JSON.parse(readFileSync(join(root, rel), "utf8"));
    } catch {
      continue;
    }
    const problems = configProblems(config);
    addFindings(findings, lintable, rel, problems);
  }
  return findings;
}

const findingsFor = cachedScan(scan);

export default repoRule(
  "Keep the shipped design system rules on, because rules loosened per repo let colours and spacing drift from the theme.",
  findingsFor,
);
