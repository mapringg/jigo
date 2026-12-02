# jigo/no-thin-services

A service.ts exists only for work a handler cannot do in one db.ts call.

## ❌ Bad

```ts apps/api/src/features/tasks/service.ts
import { listTasks } from "#/features/tasks/db.ts";

export const getTasks = async (userId: string) => listTasks(userId);
```

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";
import { archiveTask, findTask } from "#/features/tasks/db.ts";

export const tasks = factory.createApp().post("/:id/archive", describeRoute({}), async (c) => {
  const task = await findTask(c.req.param("id"));
  return c.json(await archiveTask(task), 200);
});
```

## ✅ Good

```ts apps/api/src/features/tasks/service.ts
import { archiveTask, findTask } from "#/features/tasks/db.ts";
import { ApiError } from "#/lib/errors.ts";

export async function archive(id: string) {
  const task = await findTask(id);
  if (task === null) throw new ApiError("not_found");
  return archiveTask(task);
}
```

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";
import { listTasks } from "#/features/tasks/db.ts";
import { archive } from "#/features/tasks/service.ts";

export const tasks = factory
  .createApp()
  .get("/", describeRoute({}), async (c) => c.json(await listTasks(c.var.auth.user.id), 200))
  .post("/:id/archive", describeRoute({}), async (c) => c.json(await archive(c.req.valid("param").id), 200));
```
