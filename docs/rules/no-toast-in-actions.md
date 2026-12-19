# jigo/no-toast-in-actions

The client shows feedback after the server returns the action result.

## ❌ Bad

```ts apps/web/src/features/task/task-actions.ts
"use server";
import { toast } from "sonner";
```

## ✅ Good

```ts apps/web/src/features/task/task-actions.ts
"use server";
export async function save() {
  return { ok: true };
}
```
