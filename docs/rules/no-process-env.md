# jigo/no-process-env

One env module validates every variable once, so a missing one fails at startup.

## ❌ Bad

```ts apps/api/src/features/notes/service.ts
export const apiKey = process.env.API_KEY;
```

## ✅ Good

```ts apps/api/src/features/notes/service.ts
import { env } from "#/lib/env.ts";

export const apiKey = env.API_KEY;
```
