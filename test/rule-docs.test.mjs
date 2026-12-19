import { deepEqual, notDeepEqual } from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import plugin, { LAYERS } from "../typescript/plugin/index.mjs";
import { ownerRules } from "../typescript/plugin/owners.mjs";
import { lintAsync } from "./lint.mjs";

const DOCS = join(import.meta.dirname, "..", "docs", "rules");
const FENCE = /^```(\S+) (\S+)\n([\s\S]*?)^```$/gm;
const rules = Object.values(LAYERS).flatMap((layer) => Object.keys(layer));

function examples(text) {
  const bad = text.indexOf("## ❌ Bad");
  const good = text.indexOf("## ✅ Good");
  const files = (section) => Object.fromEntries([...section.matchAll(FENCE)].map(([, , path, code]) => [path, code]));
  return { bad: files(text.slice(bad, good)), good: files(text.slice(good)) };
}

const why = (text) => text.split("\n").find((line, index) => index > 0 && line.trim() !== "");

test("every rule has a page and the index lists each rule once with its why", () => {
  const index = readFileSync(join(DOCS, "index.md"), "utf8");
  const listed = [...index.matchAll(/^- \[`jigo\/([a-z-]+)`\]\(([a-z-]+)\.md\): (.+)$/gm)];
  deepEqual(listed.map(([, name]) => name).toSorted(), rules.toSorted());
  for (const [, name, file, line] of listed) {
    deepEqual(file, name);
    deepEqual(line, why(readFileSync(join(DOCS, `${name}.md`), "utf8")));
  }
});

test("each rule's docs url points at its page", () => {
  for (const [name, rule] of Object.entries(plugin.rules))
    deepEqual(rule.meta.docs.url, `https://github.com/mapringg/jigo/blob/main/docs/rules/${name}.md`);
});

test("each rule page's bad example fails the rule and its good example passes", { concurrency: 8 }, async (t) => {
  for (const name of rules) {
    const path = join(DOCS, `${name}.md`);
    if (!existsSync(path)) continue;
    const { bad, good } = examples(readFileSync(path, "utf8"));
    const hits = async (files) =>
      (await lintAsync(t, files)).filter((item) => item.rule === `jigo(${name})`).map((item) => item.message);
    t.test(name, async () => {
      notDeepEqual(Object.keys(bad), [], `${name}: add a ❌ Bad example`);
      notDeepEqual(Object.keys(good), [], `${name}: add a ✅ Good example`);
      notDeepEqual(await hits(bad), [], `${name}: the bad example passes`);
      deepEqual(await hits(good), [], `${name}: the good example fails`);
    });
  }
});

test("each rule outside the owners table has its own module and test file", () => {
  const owned = new Set(Object.keys(LAYERS).flatMap((layer) => Object.keys(ownerRules(layer))));
  const missing = rules
    .filter((name) => !owned.has(name))
    .flatMap((name) => [`typescript/plugin/${name}.mjs`, `test/${name}.test.mjs`])
    .filter((path) => !existsSync(join(import.meta.dirname, "..", path)));
  deepEqual(missing, []);
});

test("the index lists each layer's rules in alphabetical order", () => {
  const index = readFileSync(join(DOCS, "index.md"), "utf8");
  for (const section of index.split(/^## /m).slice(1)) {
    const names = [...section.matchAll(/^- \[`jigo\/([a-z-]+)`\]/gm)].map(([, name]) => name);
    deepEqual(names, names.toSorted());
  }
});
