# jigo/no-raw-hono

Every router comes from one factory so middleware types stay shared.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { Hono } from "hono";

export const tasks = new Hono();
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { factory } from "#/factory";

export const tasks = factory.createApp();
```
