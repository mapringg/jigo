import { CHECKS } from "../ratchet/checks.mjs";
import { LAYERS } from "../typescript/plugin/index.mjs";
import { LAYER_WHEN, layerSource } from "./configs.mjs";
import { SHIPS_WHEN } from "./ratchet-checks.mjs";

export async function ruleList() {
  const lines = [];
  for (const [layer, rules] of Object.entries(LAYERS)) {
    lines.push(`${layer} lint, when ${LAYER_WHEN[layer]}:`);
    for (const [name, rule] of Object.entries(rules).toSorted(([a], [b]) => a.localeCompare(b)))
      lines.push(`  jigo/${name}: ${rule.meta.docs.description}`);
    const { off = {}, offPlugins = {}, overrides = [] } = layerSource(layer);
    for (const [name, why] of Object.entries(offPlugins)) lines.push(`  off plugin ${name}: ${why}`);
    for (const [name, why] of Object.entries(off)) lines.push(`  off ${name}: ${why}`);
    for (const { files, rules: scoped, why } of overrides)
      lines.push(`  in ${files.join(", ")}: ${Object.keys(scoped).join(", ")}; ${why}`);
    lines.push("");
  }
  lines.push("Ratchet checks jigo rules writes to .ratchet/checks.yaml:");
  for (const { id, message } of CHECKS) lines.push(`  ${id}, when ${SHIPS_WHEN[id]}: ${message}`);
  lines.push(
    '  Set "jigo": { "parity": true } in the root package.json while the repo replaces an old app, to install the parity skill and hold its parity-<app> skill to one shape.',
  );
  return lines.join("\n");
}
