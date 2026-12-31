import { test } from "@mapringg/jigo/e2e/browser";
import type { App, Screen } from "e2e";
import { expect } from "e2e";

import { savedNotes, saveNotes } from "#e2e/notes/notes.fixture.ts";

async function signIn(screen: Screen, app: App, name: string) {
  await app.open("/signin");
  await screen.getByRole("textbox", "Your name").fill(name);
  await screen.getByRole("button", "Continue").tap();
}

test("The first answer already holds the notes, so no skeleton shows", async ({ allowWrites, app, browser, screen }) => {
  allowWrites("POST /signin", "POST /api/notes");
  const name = `start-${crypto.randomUUID()}`;
  await saveNotes(name, ["Buy oat milk"]);
  await signIn(screen, app, name);
  await expect(screen.getByRole("listitem")).toHaveText([/^Buy oat milk/u]);
  const html = await browser.evaluate(async () => (await fetch("/notes")).text());
  expect(html).toContain("Buy oat milk");
  expect(html).not.toContain('aria-busy="true"');
});

test("Moving inside the app loads the notes in the browser", async ({ allowWrites, app, browser, screen }) => {
  allowWrites("POST /signin", "POST /api/notes");
  const name = `start-${crypto.randomUUID()}`;
  await signIn(screen, app, name);
  await expect(screen.getByText("No notes yet.")).toBeVisible();
  expect(await browser.evaluate(() => performance.getEntriesByType("navigation")[0]?.name.endsWith("/signin"))).toBe(
    true,
  );
});

test("A person adds a note, and an empty title is refused", async ({ allowWrites, app, browser, screen }) => {
  allowWrites("POST /signin", "POST /api/notes");
  const name = `start-${crypto.randomUUID()}`;
  await signIn(screen, app, name);
  await screen.getByRole("button", "Add note").tap();
  await expect(screen.getByText("Use 1 to 200 characters.")).toBeVisible();
  await screen.getByRole("textbox", "Title").fill("Call the bank");
  await screen.getByRole("button", "Add note").tap();
  await expect(screen.getByRole("listitem")).toHaveText([/^Call the bank/u]);
  expect(await savedNotes(name)).toEqual(["Call the bank"]);
});

test("A save that fails keeps the title and says so", async ({ allowWrites, app, browser, screen }) => {
  allowWrites("POST /signin", "POST /api/notes");
  await signIn(screen, app, `start-${crypto.randomUUID()}`);
  const notes = { url: "**/api/notes", method: "POST" };
  await browser.route(notes, async (route) => route.fulfill({ status: 500, body: "Server error" }));
  await screen.getByRole("textbox", "Title").fill("Call the bank");
  await screen.getByRole("button", "Add note").tap();
  await expect(screen.getByText("The note could not be saved.")).toBeVisible();
  await expect(screen.getByRole("textbox", "Title")).toHaveValue("Call the bank");
  await browser.unroute(notes);
});

test("An expired session leads to the sign-in page, on a first load and on a save", async ({ allowWrites, app, browser, screen }) => {
  allowWrites("POST /signin", "POST /api/notes");
  await app.open("/notes");
  await expect(browser).toHaveURL(/\/signin$/u);
  await signIn(screen, app, `start-${crypto.randomUUID()}`);
  await expect(screen.getByText("No notes yet.")).toBeVisible();
  await browser.setCookies([]);
  await browser.evaluate(async () => (await fetch("/api/sessions/current", { method: "DELETE" })).status);
  await screen.getByRole("textbox", "Title").fill("Call the bank");
  await screen.getByRole("button", "Add note").tap();
  await expect(browser).toHaveURL(/\/signin$/u);
});
