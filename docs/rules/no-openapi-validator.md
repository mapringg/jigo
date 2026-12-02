# jigo/no-openapi-validator

One validate helper formats every input error the same way.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { validator } from "hono-openapi";
import * as z from "zod";

import { factory } from "#/factory.ts";

export const tasksRoutes = factory
  .createApp()
  .post("/", validator("json", z.object({ title: z.string() })), (c) => c.json(c.req.valid("json")));
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import * as z from "zod";

import { factory } from "#/factory.ts";
import { v } from "#/lib/validate.ts";

export const tasksRoutes = factory
  .createApp()
  .post("/", v("json", z.object({ title: z.string() })), (c) => c.json(c.req.valid("json")));
```
