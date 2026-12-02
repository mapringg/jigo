# jigo/no-unknown-methods

Routes use GET, POST, PATCH and DELETE only, so every API reads the same way.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory.createApp().put("/:id", describeRoute({}), async (c) => c.body(null, 204));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory.createApp().patch("/:id", describeRoute({}), async (c) => c.body(null, 204));
```
