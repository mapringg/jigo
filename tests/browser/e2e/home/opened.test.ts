import { expect } from "e2e";

import { test } from "../../../../testing/browser.ts";

test("PASS the first text and press after opening a page reach the app", async ({
  app,
  screen,
}) => {
  await app.open("/late");
  await screen.getByRole("textbox", "Name").fill("Nok");
  await screen.getByRole("button", "Order").tap();
  await expect(screen.getByRole("status")).toHaveText("ordered Nok");
});

test("PASS browser.goto shows the page before it runs", async ({
  browser,
  screen,
}) => {
  await browser.goto("/late");
  await screen.getByRole("button", "Order").tap();
  await expect
    .poll(async () =>
      browser.evaluate('Object.keys(document.querySelector("main")).length'),
    )
    .toBeGreaterThan(0);
  await expect(screen.getByRole("status")).toHaveText("");
});

test("PASS a page without React opens at once", async ({ app, screen }) => {
  await app.open("/fields");
  await expect(screen.getByRole("textbox", "name")).toBeVisible();
});

test("PASS a part that runs later is waited for, and not what React doesn't own", async ({
  app,
  screen,
}) => {
  await app.open("/part-late");
  await screen.getByRole("link", "Menu").tap();
  await expect(screen.getByRole("status")).toHaveText("opened");
});

test.for(["/never", "/empty", "/part-never"])(
  "FAIL a page of which a part never runs (%s)",
  async (page, { app }) => {
    await app.open(page);
  },
);
