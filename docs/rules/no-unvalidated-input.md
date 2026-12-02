# jigo/no-unvalidated-input

Handlers read only validated input, so bad requests fail before any logic runs.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory.createApp().post("/", describeRoute({}), async (c) => c.json(await c.req.json(), 201));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";
import { createTaskSchema } from "#/features/tasks/schema.ts";
import { v } from "#/lib/validate.ts";

export const tasks = factory
  .createApp()
  .post("/", describeRoute({}), v("json", createTaskSchema), async (c) => c.json(c.req.valid("json"), 201));
```
