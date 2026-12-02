# jigo/no-client-refresh

Refreshing from the client refetches everything; the action should update only its cache.

## ❌ Bad

```ts apps/web/src/features/task/task-save.ts
export const save = (router: { refresh: () => void }) => {
  router.refresh();
};
```

## ✅ Good

```ts apps/web/src/features/task/task-actions.ts
import { updateTag } from "next/cache";

export const saveAction = () => {
  updateTag("tasks");
};
```
