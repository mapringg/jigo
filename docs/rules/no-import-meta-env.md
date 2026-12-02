# jigo/no-import-meta-env

One env module validates every variable once, so a missing one fails at startup.

## ❌ Bad

```ts apps/liff/src/features/notes/notes-api.ts
export const apiUrl = import.meta.env.VITE_API_URL;
```

## ✅ Good

```ts apps/liff/src/features/notes/notes-api.ts
import { env } from "#/lib/env.ts";

export const apiUrl = env.VITE_API_URL;
```
