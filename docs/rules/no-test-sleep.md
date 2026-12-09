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
