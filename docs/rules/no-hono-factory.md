# jigo/no-hono-factory

One factory module defines the app's environment types for every router.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { createFactory } from "hono/factory";

export const tasksRoutes = createFactory()
  .createApp()
  .get("/", (c) => c.json([]));
```

## ✅ Good

```ts apps/api/src/factory.ts
import { createFactory } from "hono/factory";

export type AppEnv = { Variables: { requestId: string } };

export const factory = createFactory<AppEnv>();
```

```ts apps/api/src/features/tasks/routes.ts
import { factory } from "#/factory.ts";

export const tasksRoutes = factory.createApp().get("/", (c) => c.json([]));
```
