import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

const source = "export const add = (a: number, b: number) => a + b;\n";
const vitest = 'import { expect, test, vi } from "vitest";\nimport { add } from "#/add.ts";\n';
const sleeps = (result) =>
  only(result, "no-test-sleep")
    .map((item) => item.file.split("/").at(-1))
    .toSorted();

test("test sleep rule bans real waits in tests, specs, e2e journeys and unit test helpers", (t) => {
  const result = lint(t, {
    "packages/i18n/src/add.ts": source,
    "packages/i18n/src/timeout.test.ts": `${vitest}test("waits", async () => { await new Promise((resolve) => { setTimeout(resolve, 100); }); expect(add(1, 2)).toBe(3); });\n`,
    "packages/i18n/src/global.test.ts": `${vitest}test("waits", () => { globalThis.setInterval(() => add(1, 2), 10); expect(add(1, 2)).toBe(3); });\n`,
    "packages/i18n/src/promises.test.ts": `import { setTimeout as sleep } from "node:timers/promises";\n${vitest}test("waits", async () => { await sleep(10); expect(add(1, 2)).toBe(3); });\n`,
    "packages/i18n/src/scheduler.test.ts": `import { scheduler } from "node:timers/promises";\n${vitest}test("waits", async () => { await scheduler.wait(10); expect(add(1, 2)).toBe(3); });\n`,
    "packages/i18n/src/helper.test.ts": `import { sleep } from "#/time.test-utils.ts";\n${vitest}test("waits", async () => { await sleep(2 * 50); expect(add(1, 2)).toBe(3); });\n`,
    "packages/i18n/src/time.test-utils.ts":
      "export const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });\n",
    "packages/i18n/src/legacy.spec.ts": `${vitest}test("waits", async () => { await new Promise((resolve) => { setTimeout(resolve, 5); }); expect(add(1, 2)).toBe(3); });\n`,
    "apps/web/e2e/checkout.test.ts":
      'import { expect, test } from "@playwright/test";\n\ntest("checks out", async ({ page }) => {\n  await page.goto("/");\n  await page.waitForTimeout(500);\n  await expect(page.getByRole("main")).toBeVisible();\n});\n',
  });
  deepEqual(sleeps(result), [
    "checkout.test.ts",
    "global.test.ts",
    "helper.test.ts",
    "legacy.spec.ts",
    "promises.test.ts",
    "scheduler.test.ts",
    "time.test-utils.ts",
    "timeout.test.ts",
  ]);
  deepEqual(
    only(result, "no-direct-timers").map((item) => item.file),
    [],
  );
});

test("test sleep rule allows fake clocks, product timers and unrelated helpers", (t) => {
  const result = lint(t, {
    "packages/i18n/src/add.ts": source,
    "packages/i18n/src/fake.test.ts": `${vitest}vi.useFakeTimers();\ntest("advances", () => { let done = false; setTimeout(() => { done = true; }, 100); vi.advanceTimersByTime(100); expect(done).toBe(add(0, 1) === 1); });\n`,
    "apps/web/e2e/clock.test.ts":
      'import { expect, test } from "@playwright/test";\n\ntest("expires", async ({ page }) => {\n  await page.clock.install();\n  await page.goto("/");\n  await page.clock.runFor(60_000);\n  await expect(page.getByRole("alert")).toBeVisible();\n});\n',
    "packages/i18n/src/names.test.ts": `${vitest}const delay = (value: string) => value;\ntest("names", () => { expect(delay("x")).toBe("x"); expect(add(1, 2)).toBe(3); });\n`,
    "packages/i18n/src/retry.ts": "export const later = (run: () => void) => setTimeout(run, 10);\n",
    "packages/i18n/src/local.test.ts": `${vitest}const setTimeout = (run: () => number) => run();\ntest("local", () => { expect(setTimeout(() => add(1, 2))).toBe(3); });\n`,
  });
  deepEqual(sleeps(result), []);
});

test("test sleep rule owns timers in app tests, so no-direct-timers stays out of them", (t) => {
  const result = lint(t, {
    "apps/api/src/features/notes/notes.ts": source,
    "apps/api/src/features/notes/notes.test.ts": `import { expect, test } from "vitest";\nimport { add } from "#/features/notes/notes.ts";\ntest("waits", async () => { await new Promise((resolve) => { setTimeout(resolve, 1); }); expect(add(1, 2)).toBe(3); });\n`,
    "apps/api/src/features/notes/notes-timer.ts": "export const later = (run: () => void) => setTimeout(run, 1);\n",
    "apps/api/src/e2e/clock.ts":
      'import { vi } from "vitest";\n\nvi.useFakeTimers();\nexport const tick = (run: () => void) => setTimeout(run, 1);\n',
    "apps/api/src/features/notes/clock.fixture.tsx":
      'import { vi } from "vitest";\n\nvi.useFakeTimers();\nexport const tick = (run: () => void) => setTimeout(run, 1);\n',
  });
  deepEqual(sleeps(result), ["notes.test.ts"]);
  deepEqual(
    only(result, "no-direct-timers").map((item) => item.file.split("/").at(-1)),
    ["notes-timer.ts"],
  );
});

const poll =
  'export const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });\n\nexport async function finished(url: string, polls: number): Promise<unknown> {\n  if (polls === 0) throw new Error("did not finish");\n  const result = await (await fetch(url)).json();\n  if (result.status === "done") return result;\n  await sleep(1000);\n  return finished(url, polls - 1);\n}\n';

test("test sleep rule lets e2e helpers poll other processes but not journeys, specs or pages", (t) => {
  const result = lint(t, {
    "apps/web/e2e/tasks.test-utils.ts": poll,
    "apps/web/e2e/rows.fixture.ts":
      'import { setTimeout as quiet } from "node:timers/promises";\n\nexport async function noMoreRows(count: () => Promise<number>) {\n  const before = await count();\n  await quiet(2000);\n  return (await count()) === before;\n}\n',
    "apps/web/e2e/status.ts": "export const later = (run: () => void) => globalThis.setInterval(run, 1000);\n",
    "apps/web/e2e/page.test-utils.ts":
      'import type { Page } from "@playwright/test";\n\nexport const settle = (page: Page) => page.waitForTimeout(500);\n',
    "apps/web/e2e/tasks.test.ts":
      'import { expect, test } from "@playwright/test";\nimport { finished, sleep } from "./tasks.test-utils.ts";\n\ntest("runs", async () => {\n  await sleep(1000);\n  expect(await finished("http://localhost:3000/task", 10)).toBeTruthy();\n});\n',
    "apps/web/e2e/sync.spec.ts":
      'import { expect, test } from "@playwright/test";\n\ntest("syncs", async () => {\n  await new Promise((resolve) => { setTimeout(resolve, 1000); });\n  expect(1).toBe(1);\n});\n',
  });
  deepEqual(sleeps(result), ["page.test-utils.ts", "sync.spec.ts", "tasks.test.ts"]);
});

test("no-test-sleep fails the bad example and passes the good one", (t) =>
  examples(t, "no-test-sleep", {
    bad: {
      "packages/i18n/src/save.test.ts": `import { expect, test } from "vitest";
  
  import { save } from "#/save.ts";
  
  test("saves", async () => {
    const pending = save();
    await new Promise((resolve) => {
      setTimeout(resolve, 100);
    });
    await expect(pending).resolves.toBe(true);
  });
  `,
    },
    good: {
      "packages/i18n/src/save.test.ts": `import { expect, test } from "vitest";
  
  import { save } from "#/save.ts";
  
  test("saves", async () => {
    await expect(save()).resolves.toBe(true);
  });
  `,
      "apps/web/e2e/tasks.test-utils.ts": `const sleep = (ms: number) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  
  export async function finished(url: string, polls: number): Promise<unknown> {
    if (polls === 0) throw new Error("did not finish");
    const result = await (await fetch(url)).json();
    if (result.status === "done") return result;
    await sleep(1000);
    return finished(url, polls - 1);
  }
  `,
    },
  }));
