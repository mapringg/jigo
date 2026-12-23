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
    '  Set "jigo": { "formalVerification": true } in the root package.json to also install the formal verification skills.',
    "",
    "Kubernetes checks jigo check and jigo pr run, when the repo has manifests:",
    "  Two environments never claim the same nodePort, and a NodePort service always sets one.",
    "  A container that runs Chrome mounts a memory-backed /dev/shm with a sizeLimit above 64Mi.",
    "  A kustomization only lists files that exist.",
    '  Set "jigo": { "kubernetes": { "workloads": { "<name>": { "replicas": 1, "containers": ["<name>"] } } } } in the root package.json to hold a workload to a replica count and its sidecars.',
    '  Set "environments": { "<folder>": { "nodePorts": 1 } } beside "workloads" to list every environment and how many nodePorts each one sets.',
  );
  return lines.join("\n");
}
