# jigo/no-openapi-validator

One validate helper formats every input error the same way.

## ❌ Bad

```ts apps/api/src/features/tasks/routes.ts
import { validator } from "hono-openapi";

export const check = validator;
```

## ✅ Good

```ts apps/api/src/lib/validate.ts
import { validator } from "hono-openapi";

export const v = validator;
```
