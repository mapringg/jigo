# jigo/no-test-timeout

A raised timeout hides a slow test; making it fast keeps the suite quick.

## ❌ Bad

```ts apps/web/src/features/notes/notes-save.test.ts
import { expect, test } from "vitest";

jest.setTimeout(30_000);

test("saves", () => {
  expect(1).toBe(1);
});
```

## ✅ Good

```ts apps/web/src/features/notes/notes-save.test.ts
import { expect, test } from "vitest";

test("saves", () => {
  expect(1).toBe(1);
});
```
