# jigo/no-loose-handlers

Small chained handlers with explicit statuses keep the API typed and documented.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory";

export const tasks = factory.createApp().all("/", describeRoute({}), async (c) => c.json([]));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory";

export const tasks = factory.createApp().get("/", describeRoute({}), async (c) => c.json([], 200));
```
