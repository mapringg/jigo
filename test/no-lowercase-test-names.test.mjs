import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { examples, lint, only } from "./lint.mjs";

const file = (...names) =>
  `import { test } from "#e2e/shop.fixture.ts";\n\n${names.map((name) => `${name}, async () => {});`).join("\n")}\n`;

test("every way to name an end-to-end test or group starts with a capital letter", (t) => {
  const result = lint(t, {
    "apps/web/e2e/names.test.ts": file(
      'test("a sale is saved"',
      "test(`a sale is saved`",
      'test.each([{ size: 1 }])("a sale of $size is saved"',
      'test.describe("a refused sale"',
      'test("économies"',
      'cartTest("a cart is kept"',
      'cartTest.each([1])("a cart of %s is kept"',
    ),
  });
  deepEqual(only(result, "no-lowercase-test-names").length, 7);
});

test("names that start with a capital, digit, quote or value pass, and so do steps and API tests", (t) => {
  const result = lint(t, {
    "apps/web/e2e/names.test.ts": file(
      'test("Back closes the sale"',
      'test("15 sales fit on a page"',
      'test("“back” is not a button"',
      'test.each([{ name: "Sale" }])("$name is saved"',
      'test.step("press save"',
      'save("a sale"',
    ),
    "apps/web/e2e/shop.fixture.ts": 'import { test as base } from "e2e";\n\nexport const test = base.extend({});\n',
    "apps/api/src/features/sales/routes.test.ts": 'import { test } from "vitest";\n\ntest("saves a sale", () => {});\n',
  });
  deepEqual(only(result, "no-lowercase-test-names"), []);
});

test("no-lowercase-test-names fails the bad example and passes the good one", (t) =>
  examples(t, "no-lowercase-test-names", {
    bad: { "apps/web/e2e/sale.test.ts": file('test("the new sale is in the list"') },
    good: { "apps/web/e2e/sale.test.ts": file('test("The new sale is in the list"') },
  }));
