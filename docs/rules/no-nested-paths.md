# jigo/no-nested-paths

Flat paths keep every resource at /api/<name> with at most one sub-resource.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory
  .createApp()
  .get("/:id/comments/:commentId", describeRoute({}), async (c) => c.json({}, 200));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";

export const tasks = factory.createApp().get("/:id/comments", describeRoute({}), async (c) => c.json([], 200));
```
