# jigo/no-direct-console

One log module keeps log levels and structure the same across the app.

## ❌ Bad

```ts apps/api/src/features/notes/service.ts
export function saved(id: string) {
  console.info("saved", id);
}
```

## ✅ Good

```ts apps/api/src/features/notes/service.ts
import { log } from "#/lib/log.ts";

export function saved(id: string) {
  log.info("saved", { id });
}
```
