# jigo/no-app-request

Tests call the API through the typed client so they break when routes change.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.test.ts
import { expect, test } from "vitest";

import { app } from "#/app";

test("lists tasks", async () => {
  const response = await app.request("/api/tasks");
  expect(response.status).toBe(200);
});
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.test.ts
import { expect, test } from "vitest";

import { testClient } from "#/lib/test-client";

test("lists tasks", async () => {
  const response = await testClient().api.tasks.$get();
  expect(response.status).toBe(200);
});
```
