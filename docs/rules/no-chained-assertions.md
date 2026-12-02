# jigo/no-chained-assertions

Chaining `as unknown as T` silences the type checker instead of checking the value.

## ❌ Bad

```ts apps/web/src/features/task/task-data.ts
export function readTask(input: string) {
  return input as unknown as { id: string };
}
```

## ✅ Good

```ts apps/web/src/features/task/task-data.ts
import { z } from "zod";

const taskSchema = z.object({ id: z.string() });

export function readTask(input: unknown) {
  return taskSchema.parse(input);
}
```
