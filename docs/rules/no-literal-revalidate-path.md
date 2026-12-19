# jigo/no-literal-revalidate-path

Shared routes keep invalidation paths in sync with links.

## ❌ Bad

```ts apps/web/src/features/task/task-actions.ts
import { revalidatePath } from "next/cache";
revalidatePath("/tasks");
```

## ✅ Good

```ts apps/web/src/features/task/task-actions.ts
import { revalidatePath } from "next/cache";
revalidatePath(routes.tasks);
```
