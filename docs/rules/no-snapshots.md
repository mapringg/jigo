# jigo/no-snapshots

A snapshot passes whatever the code printed when it was taken, so it guards no behavior.

## ❌ Bad

```ts packages/i18n/src/format.test.ts
import { expect, test } from "vitest";

import { format } from "#/format.ts";

test("formats", () => {
  expect(format(1200)).toMatchInlineSnapshot();
});
```

## ✅ Good

```ts packages/i18n/src/format.test.ts
import { expect, test } from "vitest";

import { format } from "#/format.ts";

test("formats", () => {
  expect(format(1200)).toBe("1,200");
});
```

Playwright's `toHaveScreenshot` stays allowed, since a pixel comparison is the only check of how a page looks.
