# jigo/no-double-invalidation

Invalidating a tag already updates the affected data, so the action can skip a full refresh.

## ❌ Bad

```ts apps/web/src/features/task/task-actions.ts
"use server";
import { refresh, updateTag } from "next/cache";
export async function save() {
  updateTag(taskTag);
  refresh();
}
```

## ✅ Good

```ts apps/web/src/features/task/task-actions.ts
"use server";
import { updateTag } from "next/cache";
export async function save() {
  updateTag(taskTag);
}
```
