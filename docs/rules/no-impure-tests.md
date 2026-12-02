# jigo/no-impure-tests

Tests that read the clock or mock modules pass or fail by chance, not by the code.

## ❌ Bad

```ts packages/i18n/src/clock.test.ts
import { expect, test } from "vitest";

test("clock", () => {
  expect(Date.now()).toBeGreaterThan(0);
});
```

## ✅ Good

```ts packages/i18n/src/add.test.ts
import { expect, test } from "vitest";

import { add } from "#/add.ts";

test("adds", () => {
  expect(add(1, 2)).toBe(3);
});
```
