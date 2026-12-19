import { deepEqual } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { lint } from "./lint.mjs";

const IGNORED = /^typescript\(TS\d+\)$|^typescript\(no-unsafe-|^typescript\(no-redundant-type-constituents\)$/;
const RECIPES = join(import.meta.dirname, "..", ".claude", "skills", "adopt-jigo", "references", "testing.md");

function recipes() {
  return [...readFileSync(RECIPES, "utf8").matchAll(/^```(?:ts|js)\n([\s\S]*?)^```$/gm)].map(([, code]) => code);
}

test("the fast-check, Stryker and navigation recipes in the adopt-jigo skill pass jigo lint", (t) => {
  const [property, seed, stryker, navigation] = recipes();
  const result = lint(t, {
    "packages/shared/src/pack.ts":
      "export const encode = (text: string) => encodeURIComponent(text);\nexport const decode = (text: string) => decodeURIComponent(text);\n",
    "packages/shared/src/pack.test.ts": property,
    "packages/shared/src/property.fixture.ts": seed,
    "packages/shared/vitest.config.ts":
      'import { defineConfig } from "vitest/config";\n\nexport default defineConfig({ test: { setupFiles: ["src/property.fixture.ts"] } });\n',
    "packages/shared/stryker.config.mjs": stryker,
    "apps/web/src/app/page.tsx": "export default function Page() { return null; }\n",
    "apps/web/src/lib/navigation.ts": navigation,
  });
  deepEqual(
    result.filter((item) => !IGNORED.test(item.rule)).map((item) => `${item.file} ${item.rule}: ${item.message}`),
    [],
  );
});
