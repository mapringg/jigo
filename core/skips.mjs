import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { parse } from "yaml";

import { SKIPPABLE_PACK, declaredSkips, honouredSkips, manifest, shippedPacks } from "./ratchet-checks.mjs";
import { jigo, run } from "./ratchet.mjs";

const CHECKS = ".ratchet/checks.yaml";

export function skippableChecks() {
  const checks = parse(readFileSync(join(jigo, CHECKS), "utf8"))?.checks ?? [];
  return new Set(checks.filter((check) => check?.from?.source === SKIPPABLE_PACK).map((check) => check.id));
}

function trackedIds(root) {
  const path = join(root, CHECKS);
  if (!existsSync(path) || run("git", ["ls-files", "--error-unmatch", CHECKS], root) === null) return null;
  try {
    const checks = parse(readFileSync(path, "utf8"))?.checks;
    return new Set((Array.isArray(checks) ? checks : []).map((check) => check?.id));
  } catch {
    return new Set();
  }
}

export function skipProblems(root) {
  const skippable = skippableChecks();
  const names = [...skippable].join(" and ");
  const found = [];
  const declared = manifest(root).jigo?.skipChecks;
  if (declared !== undefined && (!declared || typeof declared !== "object" || Array.isArray(declared)))
    found.push(
      'package.json: make jigo.skipChecks an object of check ids to reasons, such as { "lint-before-done": "CI runs pnpm lint." }.',
    );
  for (const [id, reason] of declaredSkips(root)) {
    if (!skippable.has(id))
      found.push(
        `package.json: remove ${id} from jigo.skipChecks; only ${names} can be skipped, when CI runs their command on every PR.`,
      );
    else if (typeof reason !== "string" || reason.trim() === "")
      found.push(`package.json: give ${id} in jigo.skipChecks a reason, such as the CI step that runs its command.`);
  }
  const ids = shippedPacks(root).has(SKIPPABLE_PACK) && trackedIds(root);
  if (!ids) return found;
  const skipped = honouredSkips(root, skippable);
  for (const id of skippable)
    if (!ids.has(id) && !skipped.has(id))
      found.push(
        `${CHECKS}: ${id} is missing; run pnpm exec jigo rules to restore it, or declare it in jigo.skipChecks in package.json with the reason CI makes it redundant.`,
      );
  return found;
}
