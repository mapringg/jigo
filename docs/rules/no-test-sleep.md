# jigo/no-test-sleep

A test that sleeps is slow when the wait is long and flaky when it is short.

## ❌ Bad

```ts packages/i18n/src/save.test.ts
import { expect, test } from "vitest";

import { save } from "#/save.ts";

test("saves", async () => {
  const pending = save();
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });
  await expect(pending).resolves.toBe(true);
});
```

## ✅ Good

```ts packages/i18n/src/save.test.ts
import { expect, test } from "vitest";

import { save } from "#/save.ts";

test("saves", async () => {
  await expect(save()).resolves.toBe(true);
});
```

`vi.useFakeTimers()` or Playwright's `page.clock.install()` turns the file's timers into a controlled clock, so the
rule allows them there.

A helper module under `e2e/`, such as `e2e/tasks.test-utils.ts`, may sleep between bounded polls of a process the test
does not own, like a worker's HTTP status or a database another service writes, because no event or fake clock reaches
across that boundary. Journeys, specs and `page.waitForTimeout` stay banned, since a page always has a locator to await.

```ts apps/web/e2e/tasks.test-utils.ts
const sleep = (ms: number) =>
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
```
