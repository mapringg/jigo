# jigo/no-on-error

One error handler in src/app.ts maps every error to the same response shape.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { factory } from "#/factory";

export const tasks = factory.createApp().onError((error, c) => c.json({ error: error.message }, 500));
```

## ✅ Good

```ts apps/api/src/app.ts
import { factory } from "#/factory";

export const app = factory.createApp().onError((error, c) => c.json({ error: error.message }, 500));
```
