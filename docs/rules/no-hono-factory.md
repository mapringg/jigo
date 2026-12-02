# jigo/no-hono-factory

One factory module defines the app's environment types for every router.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { createFactory } from "hono/factory";

export const factory = createFactory();
```

## ✅ Good

```ts apps/api/src/factory.ts
import { createFactory } from "hono/factory";

export const factory = createFactory();
```
