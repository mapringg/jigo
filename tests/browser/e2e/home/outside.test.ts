import type { Screen } from "e2e";
import { expect } from "e2e";

import { answerOutside, test } from "../../../../testing/browser.ts";

const press = async (screen: Screen, name: string) =>
  screen.getByRole("button", name).tap();

test.for([
  "socket",
  "ask",
  "picture",
  "number",
  "script",
  "frame",
  "font",
  "write",
  "nearby",
  "dotted",
  "cut",
  "shared",
  "helper",
  "keeper",
])(
  "FAIL a page that asks for an address outside (%s)",
  async (way, { app, screen }) => {
    await app.open("/ways");
    await press(screen, way);
    await expect(screen.getByRole("status")).toHaveText("stopped");
  },
);

test("FAIL a page that sends something outside while it closes", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/ways");
  await press(screen, "leave");
  await expect(browser).toHaveTitle("Shop");
});

test.for(["move", "redirect", "tab"])(
  "FAIL a page that leads outside (%s)",
  async (way, { app, screen }) => {
    await app.open("/ways");
    await press(screen, way);
  },
);

test("FAIL an address outside in a second tab", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/ways");
  await browser.newTab();
  await app.open("/ways");
  await press(screen, "ask");
  await expect(screen.getByRole("status")).toHaveText("stopped");
});

test("FAIL an address outside after the app starts anew", async ({
  app,
  screen,
}) => {
  await app.clearState();
  await app.open("/ways");
  await press(screen, "picture");
  await expect(screen.getByRole("status")).toHaveText("stopped");
});

test.for(["continue", "change"])(
  "FAIL the test's own route sends a request outside (%s)",
  async (way, { app, browser, screen }) => {
    await browser.route("https://ask.invalid/**", async (route) =>
      route.continue(way === "change" ? { url: "https://other.invalid/a" } : {}),
    );
    await app.open("/ways");
    await press(screen, "ask");
    await expect(screen.getByRole("status")).toHaveText("stopped");
  },
);

test("FAIL the test's own route fetches from outside", async ({
  app,
  browser,
  screen,
}) => {
  await browser.route("https://ask.invalid/**", async (route) => {
    await route.fetch();
  });
  await app.open("/ways");
  await press(screen, "ask");
  await expect(screen.getByRole("status")).toHaveText("stopped");
});

test("PASS addresses outside that the test answers itself, also in a new tab", async ({
  app,
  browser,
  screen,
}) => {
  await browser.route(/^https:\/\/\w+\.invalid\//u, async (route) =>
    route.fulfill({
      headers: {
        "access-control-allow-origin": "*",
        "content-type": "text/html",
      },
      body: "<h1>made up</h1>",
    }),
  );
  await app.open("/ways");
  await press(screen, "ask");
  await expect(screen.getByRole("status")).toHaveText("<h1>made up</h1>");
  await browser.waitForPopup(async () => press(screen, "tab"));
  await expect(screen.getByRole("heading")).toHaveText("made up");
});

test("PASS an address outside that a fake on this computer answers", async ({
  app,
  browser,
  screen,
}) => {
  await app.open("/ways");
  await answerOutside(browser, {
    outside: "https://partner.invalid/**",
    from: new URL(await browser.url()).origin,
    headers: (url) => ({ "x-user": new URL(url).hostname }),
  });
  await press(screen, "partner");
  await expect(screen.getByRole("status")).toHaveText("200 0,128,255,254,137,80");
  await browser.goto("https://partner.invalid/partner/user");
  const cookies = await browser.cookies("https://partner.invalid/partner/user");
  expect(cookies.map(({ name }) => name).toSorted()).toEqual(["one", "two"]);
});

test("FAIL a fake that is not on this computer", async ({ browser }) => {
  await answerOutside(browser, {
    outside: "https://partner.invalid/**",
    from: "https://fake.invalid",
  });
});

test("PASS a page that only gets ready for an address outside, and cannot call one, also after the app starts anew", async ({
  app,
  screen,
}) => {
  await app.open("/ways");
  await press(screen, "call");
  await expect(screen.getByRole("status")).toHaveText("undefined");
  await app.clearState();
  await app.open("/ways");
  await press(screen, "call");
  await expect(screen.getByRole("status")).toHaveText("undefined");
});

test.for(["at first", "after the app starts anew"])(
  "PASS the browser has the name of a normal Chrome, for the page and for the server (%s)",
  async (when, { app, screen }) => {
    if (when !== "at first") {
      await app.clearState();
    }
    await app.open("/ways");
    await press(screen, "names");
    const named = screen.getByRole("status");
    await expect(named).toHaveText(
      /Chrome\/\d+\.0\.0\.0.*Chrome\/\d+\.0\.0\.0.*"Google Chrome";v="\d+"/su,
    );
    await expect(named).not.toHaveText(/headless/iu);
  },
);
