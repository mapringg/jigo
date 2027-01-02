import { z } from "zod/mini";

import { pressBack, test } from "../../../../../tools/browser/browser.ts";
import type { OpenKeptPage } from "../../../../../tools/browser/kept-pages.ts";
import { launcherStatus } from "../../../../../tools/launcher/launcher.ts";

const statusSchema = z.object({ origins: z.object({ signedIn: z.url() }) });

async function open(openKeptPage: OpenKeptPage, address: string) {
  const { origins } = await launcherStatus(statusSchema);
  const page = await openKeptPage(origins.signedIn);
  await page.goto(address);
  return page;
}

test("PASS Back shows a page from memory, also when it had an open socket", async ({
  allowWrites,
  openKeptPage,
}) => {
  allowWrites("POST /orders");
  const page = await open(openKeptPage, "/");
  await page.evaluate(() => {
    Object.assign(globalThis, {
      socket: new WebSocket(`ws://${location.host}/live`),
    });
  });
  await page.getByRole("button", { name: "Order" }).click();
  await page.getByText("204", { exact: true }).waitFor();
  await page.locator("html[data-kept=false]").waitFor();
  await page.goto("/ways");
  await pressBack(page, { to: "/", kept: true });
  await page.getByText("204", { exact: true }).waitFor();
});

test("FAIL an unplanned write in a kept page is stopped", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("not saved", { exact: true }).waitFor();
});

test.for(["ask", "socket"])(
  "FAIL a kept page that asks for an address outside (%s)",
  async (way, { openKeptPage }) => {
    const page = await open(openKeptPage, "/ways");
    await page.getByRole("button", { name: way, exact: true }).click();
    await page.getByText("stopped", { exact: true }).waitFor();
  },
);
