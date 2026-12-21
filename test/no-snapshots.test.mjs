import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

const snapshot =
  'import { expect, test } from "vitest";\n\ntest("x", () => {\n  expect.hasAssertions();\n  expect(1).toMatchInlineSnapshot();\n});\n';
const files = (result) =>
  only(result, "no-snapshots")
    .map((item) => item.file.split("/").at(-1))
    .toSorted();

test("snapshots fail in tests, specs, e2e journeys and helpers of every extension", (t) => {
  const result = lint(t, {
    "packages/i18n/src/a.test.mjs": snapshot,
    "packages/i18n/src/b.spec.ts": snapshot,
    "packages/i18n/src/c.test-utils.tsx":
      'import { expect } from "vitest";\n\nexport const same = (value: unknown) => {\n  expect(value).toMatchSnapshot();\n};\n',
    "packages/i18n/src/d.test.ts":
      'import { expect, test } from "vitest";\n\ntest("x", async () => {\n  expect.hasAssertions();\n  expect(() => JSON.parse("{")).toThrowErrorMatchingInlineSnapshot();\n  await expect(Promise.resolve(1)).resolves.not.toMatchFileSnapshot("x.txt");\n});\n',
    "apps/web/e2e/checkout.test.ts":
      'import { expect, test } from "@playwright/test";\n\ntest("checks out", async ({ page }) => {\n  await page.goto("/");\n  await expect(page.getByRole("main")).toMatchAriaSnapshot("- main");\n  expect.soft(await page.title()).toMatchSnapshot();\n});\n',
  });
  deepEqual(files(result), [
    "a.test.mjs",
    "b.spec.ts",
    "c.test-utils.tsx",
    "checkout.test.ts",
    "checkout.test.ts",
    "d.test.ts",
    "d.test.ts",
  ]);
});

test("snapshots stay allowed outside tests and for screenshots and unrelated names", (t) => {
  const result = lint(t, {
    "packages/i18n/src/view.ts": "export const toMatchSnapshot = (value: string) => value;\n",
    "packages/i18n/src/view.test.ts":
      'import { expect, test } from "vitest";\n\nimport { toMatchSnapshot } from "#/view.ts";\n\ntest("x", () => {\n  expect.hasAssertions();\n  expect(toMatchSnapshot("a")).toBe("a");\n});\n',
    "apps/web/e2e/home.test.ts":
      'import { expect, test } from "@playwright/test";\n\ntest("home", async ({ page }) => {\n  await page.goto("/");\n  await expect(page).toHaveScreenshot();\n});\n',
  });
  deepEqual(files(result), []);
});

test("no-snapshots fails the bad example and passes the good one", (t) =>
  examples(t, "no-snapshots", {
    bad: {
      "packages/i18n/src/format.test.ts": `import { expect, test } from "vitest";
  
  import { format } from "#/format.ts";
  
  test("formats", () => {
    expect(format(1200)).toMatchInlineSnapshot();
  });
  `,
    },
    good: {
      "packages/i18n/src/format.test.ts": `import { expect, test } from "vitest";
  
  import { format } from "#/format.ts";
  
  test("formats", () => {
    expect(format(1200)).toBe("1,200");
  });
  `,
    },
  }));
