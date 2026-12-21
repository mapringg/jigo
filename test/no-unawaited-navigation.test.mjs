import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

const journey = (body) =>
  `import { expect, test } from "@playwright/test";\n\ntest("navigates", async ({ page }) => {\n  await page.goto("/");\n${body}\n});\n`;

test("unawaited navigation rule bans reading page.url() and an unawaited toHaveURL", (t) => {
  const result = lint(t, {
    "apps/web/e2e/read.test.ts": journey('  expect(page.url()).toContain("/home");'),
    "apps/web/e2e/not.test.ts": journey('  expect(page.url()).not.toBe("/");'),
    "apps/web/e2e/popup.test.ts": journey(
      '  const popupPage = await page.waitForEvent("popup");\n  expect(popupPage.url()).toBe("/");',
    ),
    "apps/web/e2e/floating.test.ts": journey('  void page.title();\n  expect(page).toHaveURL("/home");'),
  });
  deepEqual(ruleFiles(result, "no-unawaited-navigation"), [
    "apps/web/e2e/floating.test.ts",
    "apps/web/e2e/not.test.ts",
    "apps/web/e2e/popup.test.ts",
    "apps/web/e2e/read.test.ts",
  ]);
});

test("unawaited navigation rule allows awaited and returned toHaveURL and product code", (t) => {
  const result = lint(t, {
    "apps/web/e2e/awaited.test.ts": journey('  await expect(page).toHaveURL("/home");'),
    "apps/web/e2e/negated.test.ts": journey('  await expect(page).not.toHaveURL("/");'),
    "apps/web/e2e/together.test.ts": journey('  await Promise.all([expect(page).toHaveURL("/home")]);'),
    "apps/web/e2e/response.test.ts": journey(
      '  const response = await page.waitForResponse("**/api/notes");\n  expect(response.url()).toContain("/api/notes");',
    ),
    "apps/web/e2e/helper.ts":
      'import { expect, type Page } from "@playwright/test";\nexport const atHome = (page: Page) => expect(page).toHaveURL("/home");\n',
    "packages/links/src/link.ts": "export const href = (page: { url: () => string }) => page.url();\n",
  });
  deepEqual(ruleFiles(result, "no-unawaited-navigation"), []);
});

test("no-unawaited-navigation fails the bad example and passes the good one", (t) =>
  examples(t, "no-unawaited-navigation", {
    bad: {
      "apps/web/e2e/sign-in.test.ts": `import { expect, test } from "@playwright/test";
  
  test("signs in", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByRole("button", { name: "Sign in" }).click();
    expect(page.url()).toContain("/home");
  });
  `,
    },
    good: {
      "apps/web/e2e/sign-in.test.ts": `import { expect, test } from "@playwright/test";
  
  test("signs in", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\\/home$/);
  });
  `,
    },
  }));
