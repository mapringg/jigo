import type { Screen } from "e2e";
import { expect } from "e2e";
import { z } from "zod/mini";

import { test, waitUntilStill } from "../../../../testing/browser.ts";
import { launcherStatus } from "../../../../testing/launcher.ts";

const statusSchema = z.object({ origins: z.object({ signedIn: z.url() }) });

async function saved() {
  const { origins } = await launcherStatus(statusSchema);
  const response = await fetch(`${origins.signedIn}/saved`);
  return z.array(z.string()).parse(await response.json());
}

async function press(screen: Screen, name: string, says: string) {
  await screen.getByRole("button", name).tap();
  await expect(screen.getByRole("status")).toHaveText(says);
}

test("PASS a planned write reaches the server", async ({
  allowWrites,
  app,
  screen,
}) => {
  allowWrites("POST /orders", "DELETE /orders/:id");
  await app.open("/");
  await press(screen, "Order", "204");
  await press(screen, "Cancel", "204");
  expect(await saved()).toEqual(["POST /orders", "DELETE /orders/41"]);
});

test("FAIL an unplanned write is stopped, even when the test expects nothing of it", async ({
  allowWrites,
  app,
  screen,
}) => {
  allowWrites("POST /orders/:id", "DELETE /orders");
  const before = await saved();
  await app.open("/");
  await press(screen, "Cancel", "not saved");
  expect(await saved()).toEqual(before);
});

test("PASS a write that the test answers itself needs no plan", async ({
  app,
  browser,
  screen,
}) => {
  await browser.route({ method: "POST", url: "**/orders" }, async (route) =>
    route.fulfill({ status: 202 }),
  );
  await app.open("/");
  await press(screen, "Order", "202");
});

test("FAIL a plan that nobody understands", async ({ allowWrites }) => {
  allowWrites("/orders");
});

const top = 'document.querySelector("aside").getBoundingClientRect().top';

test("PASS waiting until still sees the end of a slide, beside a wheel and a drawing that never stop", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/");
  const before = await browser.evaluate<number>(top);
  await screen.getByRole("button", "Slide").tap();
  await waitUntilStill(browser);
  expect(await browser.evaluate<number>(top)).toBe(before + 300);
  await screen.getByRole("button", "Jump").tap();
  await waitUntilStill(browser);
  expect(await browser.evaluate<number>(top)).toBe(before + 500);
});

test("FAIL waiting for a page that never stops", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/");
  await screen.getByRole("button", "Drift").tap();
  await waitUntilStill(browser, { timeout: 1000 });
});
