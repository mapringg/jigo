import type { Screen } from "e2e";
import { expect } from "e2e";
import { z } from "zod/mini";

import { test, waitUntilStill } from "../../../../../tools/browser/browser.ts";
import { launcherStatus } from "../../../../../tools/launcher/launcher.ts";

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
  browser,
  screen,
}) => {
  allowWrites("POST /orders", "DELETE /orders/:id");
  await app.open("/");
  await expect(browser).toHaveURL(/\/$/u);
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

test.for(["continue", "fetch", "change", "unroute", "forget"])(
  "FAIL an unplanned write that the test's own route sends on (%s)",
  async (way, { app, browser, screen }) => {
    const before = await saved();
    if (way === "unroute") {
      await browser.unrouteAll();
    } else if (way === "forget") {
      await browser.unroute({ method: "POST", url: /^https?:/u });
    } else {
      await browser.route("**/orders", async (route) => {
        if (way === "fetch") {
          await route.fetch();
        }
        await route.continue(way === "change" ? { method: "PATCH" } : {});
      });
    }
    await app.open("/");
    await press(screen, "Order", "not saved");
    expect(await saved()).toEqual(before);
  },
);

test("PASS a planned write goes on with what the test's own route changed", async ({
  allowWrites,
  app,
  browser,
  screen,
}) => {
  allowWrites("PATCH /orders");
  await browser.route("**/orders", async (route) =>
    route.continue({ method: "PATCH" }),
  );
  await app.open("/");
  await press(screen, "Order", "204");
  const all = await saved();
  expect(all.at(-1)).toBe("PATCH /orders");
});

test("PASS a planned write that a route makes, in small letters and at another address", async ({
  allowWrites,
  app,
  browser,
  screen,
}) => {
  allowWrites("POST /shop/other");
  await app.open("/");
  await browser.route("**/orders", async (route) =>
    route.continue({ method: "post", url: "shop/other" }),
  );
  await press(screen, "Order", "204");
  const all = await saved();
  expect(all.at(-1)).toBe("POST /shop/other");
});

test("PASS waiting until still sees the end of a scroll inside a text", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/");
  await screen.getByRole("button", "Read").tap();
  await waitUntilStill(browser);
  expect(
    await browser.evaluate<number>('document.querySelector(".long").scrollTop'),
  ).toBe(800);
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
