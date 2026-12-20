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

function trackedLevels(root) {
  const path = join(root, CHECKS);
  if (!existsSync(path) || run("git", ["ls-files", "--error-unmatch", CHECKS], root) === null) return null;
  try {
    const checks = parse(readFileSync(path, "utf8"))?.checks;
    return new Map((Array.isArray(checks) ? checks : []).map((check) => [check?.id, check?.level]));
  } catch {
    return new Map();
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
        `package.json: remove ${id} from jigo.skipChecks; only ${names} can be skipped, when CI runs lint and the tests the change affects on every PR.`,
      );
    else if (typeof reason !== "string" || reason.trim() === "")
      found.push(`package.json: give ${id} in jigo.skipChecks a reason, such as the CI step that runs its command.`);
  }
  const levels = shippedPacks(root).has(SKIPPABLE_PACK) && trackedLevels(root);
  if (!levels) return found;
  const skipped = honouredSkips(root, skippable);
  const restore =
    "run pnpm exec jigo rules to restore it, or declare it in jigo.skipChecks in package.json with the reason CI makes it redundant.";
  for (const id of skippable) {
    if (skipped.has(id)) continue;
    if (!levels.has(id)) found.push(`${CHECKS}: ${id} is missing; ${restore}`);
    else if (levels.get(id) !== "enforce") found.push(`${CHECKS}: ${id} is lowered to ${levels.get(id)}; ${restore}`);
  }
  return found;
}
