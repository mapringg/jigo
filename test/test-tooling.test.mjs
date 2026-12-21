import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint } from "./lint.mjs";

const IGNORED = /^typescript\(TS\d+\)$|^typescript\(no-unsafe-|^typescript\(no-redundant-type-constituents\)$/;
const PROPERTY = `import { fc, test } from "@fast-check/vitest";
import { expect } from "vitest";

import { decode, encode } from "#/pack.ts";

test.prop([fc.string()])("decode reverses encode", (text) => {
  expect.hasAssertions();
  expect(decode(encode(text))).toBe(text);
});
`;

const SEED = `import { fc } from "@fast-check/vitest";

fc.configureGlobal({ seed: 42, numRuns: 200 });
`;

const STRYKER = `export default {
  testRunner: "vitest",
  mutate: ["src/pack.ts"],
  incremental: true,
  thresholds: { high: 90, low: 80, break: 80 },
  reporters: ["clear-text", "progress"],
};
`;

const NAVIGATION = `import { runNavigationTest } from "@mapringg/jigo/web/navigation";
import { instant } from "@next/playwright";
import next from "next";
import { chromium } from "playwright";

await runNavigationTest({
  modules: { next, chromium, instant },
  cookies: [{ name: "session", value: crypto.randomUUID() }],
  api: {
    envVar: "API_URL",
    handle(_req, { path, hold }) {
      if (path === "/api/items") return { body: { items: [{ id: "alpha", name: "Alpha" }] } };
      if (path === "/api/items/alpha") return hold({ body: { id: "alpha", name: "Alpha" } });
      return { status: 404, body: {} };
    },
  },
  routes: [
    {
      name: "Item",
      from: "/items",
      to: "/items/alpha",
      skeleton: 'main > div[aria-hidden="true"]',
      content: (page) => page.locator("article"),
    },
  ],
});
`;

test("fast-check properties, a Stryker config and a navigation test pass jigo lint", (t) => {
  const result = lint(t, {
    "packages/shared/src/pack.ts":
      "export const encode = (text: string) => encodeURIComponent(text);\nexport const decode = (text: string) => decodeURIComponent(text);\n",
    "packages/shared/src/pack.test.ts": PROPERTY,
    "packages/shared/src/property.fixture.ts": SEED,
    "packages/shared/vitest.config.ts":
      'import { defineConfig } from "vitest/config";\n\nexport default defineConfig({ test: { setupFiles: ["src/property.fixture.ts"] } });\n',
    "packages/shared/stryker.config.mjs": STRYKER,
    "apps/web/src/app/page.tsx": "export default function Page() { return null; }\n",
    "apps/web/src/lib/navigation.ts": NAVIGATION,
  });
  deepEqual(
    result.filter((item) => !IGNORED.test(item.rule)).map((item) => `${item.file} ${item.rule}: ${item.message}`),
    [],
  );
});
