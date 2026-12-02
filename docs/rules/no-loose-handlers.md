# jigo/no-loose-handlers

Routers are one chain of small inline handlers.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

const tasks = factory.createApp();

tasks.get("/", describeRoute({}), async (c) => c.json([], 200));

export { tasks };
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";
import { listTasks } from "#/features/tasks/db.ts";

export const tasks = factory
  .createApp()
  .get("/", describeRoute({}), async (c) => c.json(await listTasks(c.var.auth.user.id), 200));
```
