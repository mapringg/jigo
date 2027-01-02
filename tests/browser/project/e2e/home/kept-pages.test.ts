import { expect } from "e2e";
import { z } from "zod/mini";

import { pressBack, test } from "../../../../../tools/browser/browser.ts";
import type {
  KeptPage,
  OpenKeptPage,
} from "../../../../../tools/browser/kept-pages.ts";
import { launcherStatus } from "../../../../../tools/launcher/launcher.ts";

type Route = Parameters<Parameters<KeptPage["route"]>[1]>[0];

const statusSchema = z.object({ origins: z.object({ signedIn: z.url() }) });

async function saved() {
  const { origins } = await launcherStatus(statusSchema);
  const response = await fetch(`${origins.signedIn}/saved`);
  return z.array(z.string()).parse(await response.json());
}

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

test("PASS Back shows a file of the app from memory, so it proves that the browser keeps pages", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/favicon.svg");
  await page.goto("/ways");
  await pressBack(page, { to: "/favicon.svg", kept: true });
  await page.goto("/shared.js");
  await page.goto("/ways");
  await pressBack(page, { to: "/shared.js", kept: true });
});

test("PASS Back to a page that is not kept loads it, and a wrong expectation says what was shown", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/?q=1");
  const popup = page.waitForEvent("popup");
  await page.evaluate('void open("/ways")');
  await popup;
  await page.goto("/ways");
  await pressBack(page, { to: "/?q=1", kept: false });
  await page.goto("/ways");
  page.setDefaultTimeout(2000);
  const said = await pressBack(page, { to: "/", kept: true }).then(
    () => "nothing",
    String,
  );
  expect(said).toMatch(
    /Back must show \S+\/ with data-kept=true, and showed \S+\/\?q=1 with data-kept=false/u,
  );
});

test("PASS Back that goes nowhere, or stays on the page, does not count as a page that was shown", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/#top");
  await page.evaluate('history.pushState({}, "", "/#top")');
  page.setDefaultTimeout(2000);
  const said = await pressBack(page, { to: "/#top", kept: false }).then(
    () => "nothing",
    String,
  );
  expect(said).toMatch(/showed \S+\/#top with data-kept=still here/u);
});

test("PASS a page with fields makes the browser ask nobody, and a new load after Back still shows typed text", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/fields");
  const popup = page.waitForEvent("popup");
  await page.evaluate('void open("/ways")');
  await popup;
  await page.getByLabel("search").fill("made up");
  await page.getByLabel("name").fill("Zoe");
  await page.getByLabel("mail").fill("zoe@shop.invalid");
  await page.getByLabel("password").fill("made-up");
  await page.getByLabel("note").fill("typed");
  await page.waitForTimeout(2000);
  await page.goto("/ways");
  await pressBack(page, { to: "/fields", kept: false });
  await page.waitForFunction(() =>
    ["made up", "Zoe", "zoe@shop.invalid", "typed"].every((text) =>
      [...document.querySelectorAll("input, textarea")].some(
        (field) => Reflect.get(field, "value") === text,
      ),
    ),
  );
});

test("PASS a kept page has the name of a normal Chrome", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/ways");
  await page.getByRole("button", { name: "names" }).click();
  await page.getByRole("status").getByText("Chrome/").waitFor();
  expect(await page.getByRole("status").textContent()).not.toMatch(/Headless/u);
});

test("PASS two people have their own session in the same test", async ({
  openKeptPage,
}) => {
  const first = await open(openKeptPage, "/");
  const second = await open(openKeptPage, "/");
  await first.evaluate(() => localStorage.setItem("who", "first"));
  expect(await second.evaluate(() => localStorage.getItem("who"))).toBe(null);
});

test.for(["page", "context"])(
  "PASS a route that the test removes is not used again (%s)",
  async (way, { openKeptPage }) => {
    const page = await open(openKeptPage, "/");
    const target = way === "context" ? page.context() : page;
    const used: string[] = [];
    const note = async (route: Route) => {
      used.push(route.request().url());
      await route.fallback();
    };
    await target.route("**/ways", note);
    await page.goto("/ways");
    expect(used).toHaveLength(1);
    await target.unroute("**/ways", note);
    await page.goto("/");
    await page.goto("/ways");
    expect(used).toHaveLength(1);
  },
);

test("FAIL an unplanned write in a kept page is stopped", async ({
  openKeptPage,
}) => {
  const page = await open(openKeptPage, "/");
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("not saved", { exact: true }).waitFor();
});

test.for(["page", "context", "fetch", "change", "forget", "remove"])(
  "FAIL an unplanned write that the test's own route sends on in a kept page (%s)",
  async (way, { openKeptPage }) => {
    const page = await open(openKeptPage, "/");
    const context = page.context();
    if (way === "forget") {
      await context.unrouteAll();
    } else if (way === "remove") {
      await context.unroute(/^https?:/u);
    } else {
      const target = way === "context" ? context : page;
      await target.route("**/orders/41", async (route) => {
        await (way === "fetch"
          ? route.fulfill({ response: await route.fetch() })
          : route.continue(way === "change" ? { method: "PUT" } : {}));
      });
    }
    const before = await saved();
    await page.getByRole("button", { name: "Cancel" }).click();
    await page.waitForTimeout(300);
    expect(await saved()).toEqual(before);
  },
);

test.for(["ask", "picture", "socket", "helper", "keeper"])(
  "FAIL a kept page that asks for an address outside (%s)",
  async (way, { openKeptPage }) => {
    const page = await open(openKeptPage, "/ways");
    await page.getByRole("button", { name: way, exact: true }).click();
    await page.getByText("stopped", { exact: true }).waitFor();
  },
);
