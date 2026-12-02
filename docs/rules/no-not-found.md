# jigo/no-not-found

Missing records throw one error type so every 404 has the same shape.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { factory } from "#/factory";

export const tasks = factory.createApp().notFound((c) => c.json({ error: "missing" }, 404));
```

## ✅ Good

```ts apps/api/src/app.ts
import { factory } from "#/factory";

export const app = factory.createApp().notFound((c) => c.json({ error: "not_found" }, 404));
```
