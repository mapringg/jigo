# jigo/no-unawaited-navigation

Reading the URL once races the navigation; a waiting assertion retries until it lands.

## ❌ Bad

```ts apps/web/e2e/sign-in.test.ts
import { expect, test } from "@playwright/test";

test("signs in", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in" }).click();
  expect(page.url()).toContain("/home");
});
```

## ✅ Good

```ts apps/web/e2e/sign-in.test.ts
import { expect, test } from "@playwright/test";

test("signs in", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/home$/);
});
```
