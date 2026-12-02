# jigo/no-undescribed-routes

Every route documents its responses, so the OpenAPI spec and client stay complete.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { factory } from "#/factory.ts";

export const tasks = factory.createApp().get("/", async (c) => c.json([], 200));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";
import { taskListSchema } from "#/features/tasks/schema.ts";
import { jsonResponse } from "#/lib/openapi.ts";

export const tasks = factory
  .createApp()
  .get("/", describeRoute({ responses: { 200: jsonResponse("Tasks", taskListSchema) } }), async (c) => c.json([], 200));
```
