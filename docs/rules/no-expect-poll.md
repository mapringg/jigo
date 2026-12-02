# jigo/no-expect-poll

Polling hides slow or racy code; awaiting the real event keeps tests fast and exact.

## ❌ Bad

```ts apps/web/src/features/notes/notes-save.test.ts
import { expect, test } from "vitest";

import { saved } from "#/features/notes/notes-save.ts";

test("saves", async () => {
  await expect.poll(() => saved()).toBe(true);
});
```

## ✅ Good

```ts apps/web/src/features/notes/notes-save.test.ts
import { expect, test } from "vitest";

import { save } from "#/features/notes/notes-save.ts";

test("saves", async () => {
  await expect(save()).resolves.toBe(true);
});
```
