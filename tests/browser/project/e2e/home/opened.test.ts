import { expect } from "e2e";

import { test } from "../../../../../tools/browser/browser.ts";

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

test.for(["/fields", "/root-text"])(
  "PASS a page with nothing to wait for opens (%s)",
  async (page, { app }) => {
    await app.open(page);
  },
);

test.for([
  "/part-late",
  "/activity-late",
  "/root-late",
  "/root-anew",
  "/root-beside",
  "/app-late",
])(
  "PASS a part that runs later is waited for, and not what React doesn't own (%s)",
  async (page, { app, screen }) => {
    await app.open(page);
    await screen.getByRole("button", "Ready").tap();
    await screen.getByRole("link", "Menu").tap();
    await expect(screen.getByRole("button", "Pressed")).toBeVisible();
    await expect(screen.getByRole("status")).toHaveText("opened");
  },
);

test("PASS a button beside a text that runs later counts its press", async ({
  app,
  screen,
}) => {
  await app.open("/text-late");
  await screen.getByRole("button", "Ready").tap();
  await expect(screen.getByRole("button", "Pressed")).toBeVisible();
});

test.for(["/never", "/empty", "/part-never"])(
  "FAIL a page of which a part never runs (%s)",
  async (page, { app }) => {
    await app.open(page);
  },
);
