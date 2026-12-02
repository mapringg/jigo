# jigo/no-implicit-status

An explicit status on every response keeps the typed client's status unions exact.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory.createApp().get("/", describeRoute({}), async (c) => c.json([]));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory.createApp().get("/", describeRoute({}), async (c) => c.json([], 200));
```
