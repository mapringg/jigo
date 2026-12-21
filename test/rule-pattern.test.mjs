import { deepEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { LINT_LAYERS, compile, layerSource } from "../core/configs.mjs";
import { SHIPS_WHEN } from "../core/ratchet-checks.mjs";
import { CHECKS } from "../ratchet/checks.mjs";
import plugin, { DEPRECATED, LAYERS } from "../typescript/plugin/index.mjs";
import { ownerRules } from "../typescript/plugin/owners.mjs";

const ROOT = join(import.meta.dirname, "..");
const ID = /^no-[a-z]+(?:-[a-z]+)*$/;
const ADOPTERS = new Set(
  [...readFileSync(join(import.meta.dirname, "adopter-names.test.mjs"), "utf8").matchAll(/"([\da-f]{64})"/g)].map(
    ([, hash]) => hash,
  ),
);
const named = (text) =>
  (text.toLowerCase().match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? []).some((word) =>
    ADOPTERS.has(createHash("sha256").update(word).digest("hex")),
  );

export function messageProblems(id, message) {
  const found = [];
  if (!ID.test(id)) found.push(`${id}: name the rule no-<bad outcome>`);
  if (!/^[A-Z][^]*?, because [^]+[^.]\.$/.test(message)) found.push(`${id}: write "<Do this>, because <why>."`);
  if (/[.!?]\s+[A-Z]/.test(message)) found.push(`${id}: keep the message to one sentence`);
  if (message.split(/\s+/).length > 25) found.push(`${id}: keep the message to 25 words`);
  if (named(message)) found.push(`${id}: drop the project name`);
  return found;
}

const rules = Object.values(LAYERS).flatMap((layer) => Object.entries(layer));

test("every lint rule is named no-<bad outcome> and says what to do and why in one short sentence", () => {
  deepEqual(
    rules.flatMap(([name, rule]) => messageProblems(name, rule.meta.docs.description)),
    [],
  );
});

test("renamed rules keep their old ids for one release as deprecated aliases", () => {
  for (const [old, name] of Object.entries(DEPRECATED)) {
    deepEqual(plugin.rules[old].meta.deprecated, true);
    deepEqual(plugin.rules[old].meta.replacedBy, [name]);
  }
  deepEqual(
    Object.keys(plugin.rules).toSorted(),
    [...rules.map(([name]) => name), ...Object.keys(DEPRECATED)].toSorted(),
  );
});

test("each rule outside the owners table has its own module and a test file that runs its examples", () => {
  const owned = new Set(Object.keys(LAYERS).flatMap((layer) => Object.keys(ownerRules(layer))));
  const missing = rules
    .filter(([name]) => !owned.has(name))
    .flatMap(([name]) => [`typescript/plugin/${name}.mjs`, `test/${name}.test.mjs`])
    .filter(
      (path) =>
        !existsSync(join(ROOT, path)) ||
        (path.startsWith("test/") && !readFileSync(join(ROOT, path), "utf8").includes("examples(t, ")),
    );
  deepEqual(missing, []);
  const examples = readFileSync(join(import.meta.dirname, "owners.test.mjs"), "utf8");
  deepEqual(
    [...owned].filter(
      (name) =>
        !examples.includes(`  "${name}": {\n    bad:`) &&
        !(
          existsSync(join(import.meta.dirname, `${name}.test.mjs`)) &&
          readFileSync(join(import.meta.dirname, `${name}.test.mjs`), "utf8").includes("examples(t, ")
        ),
    ),
    [],
  );
});

test("each layer config turns on exactly that layer's rules and gives every off rule a reason", async () => {
  for (const layer of Object.keys(LAYERS)) {
    const source = layerSource(layer);
    const on = Object.keys(source.rules ?? {}).filter((rule) => rule.startsWith("jigo/"));
    deepEqual(on.map((rule) => rule.slice(5)).toSorted(), Object.keys(LAYERS[layer]).toSorted(), layer);
    deepEqual(
      Object.entries(source.off ?? {}).filter(([, why]) => typeof why !== "string" || !why.trim()),
      [],
    );
    deepEqual(
      (source.overrides ?? []).filter(({ why }) => !why),
      [],
    );
  }
});

test("each oxlint.json is the build of its oxlint.mjs source", async () => {
  for (const layer of LINT_LAYERS)
    deepEqual(
      JSON.parse(readFileSync(join(ROOT, layer, "oxlint.json"), "utf8")),
      compile(layerSource(layer)),
      `${layer}/oxlint.json is stale; run pnpm configs`,
    );
});

test("every Ratchet check has one field set and the same message shape as the lint rules", () => {
  deepEqual(
    CHECKS.filter((check) => Object.keys(check).join() !== "id,kind,match,message,examples").map(({ id }) => id),
    [],
  );
  deepEqual(
    CHECKS.flatMap(({ id, message }) => messageProblems(id, message)),
    [],
  );
  deepEqual(
    Object.keys(SHIPS_WHEN),
    CHECKS.map(({ id }) => id),
  );
  const own = parse(readFileSync(join(ROOT, ".ratchet", "checks.yaml"), "utf8")).checks;
  deepEqual(
    own.flatMap(({ id, message }) => messageProblems(id, message)),
    [],
  );
});

test("jigo rules --list prints every lint rule and Ratchet check with its message", () => {
  const out = execFileSync(join(ROOT, "bin", "jigo"), ["rules", "--list"], { encoding: "utf8" });
  for (const [name, rule] of rules)
    deepEqual(out.includes(`jigo/${name}: ${rule.meta.docs.description}\n`), true, name);
  for (const { id, message } of CHECKS)
    deepEqual(out.includes(`${id}, when ${SHIPS_WHEN[id]}: ${message}\n`), true, id);
});
