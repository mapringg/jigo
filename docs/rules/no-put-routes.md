# jigo/no-put-routes

Partial PATCH updates avoid clients overwriting fields they did not send.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory";

export const tasks = factory.createApp().put("/:id", describeRoute({}), async (c) => c.body(null, 204));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory";

export const tasks = factory.createApp().patch("/:id", describeRoute({}), async (c) => c.body(null, 204));
```
