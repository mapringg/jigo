# jigo/no-typeof

Parsing at the boundary checks a value once; typeof checks scatter the same doubt everywhere.

## ❌ Bad

```ts apps/web/src/features/task/task-data.ts
export function taskTitle(value: unknown) {
  return typeof value === "string" ? value : "";
}
```

## ✅ Good

```ts apps/web/src/features/task/task-data.ts
import { z } from "zod";

export function taskTitle(value: unknown) {
  return z.string().catch("").parse(value);
}
```
