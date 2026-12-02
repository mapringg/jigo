# jigo/no-raw-validator

One validate helper formats every input error the same way.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { zValidator } from "@hono/zod-validator";

export const check = zValidator;
```

## ✅ Good

```ts apps/api/src/features/tasks/routes.ts
import { v } from "#/lib/validate";

export const check = v;
```
