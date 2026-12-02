# jigo/no-stray-query-options

Keeping query keys in one -queries.ts file per feature makes invalidation findable.

## ❌ Bad

```tsx apps/web/src/features/task/task-list.tsx
import { queryOptions, useSuspenseQuery } from "#/lib/query.ts";

export function TaskList() {
  const { data } = useSuspenseQuery(queryOptions({ queryKey: ["tasks"], queryFn: async () => [] }));
  return <p>{data.length}</p>;
}
```

## ✅ Good

```ts apps/web/src/features/task/task-queries.ts
import { queryOptions } from "#/lib/query.ts";

export const tasksQuery = queryOptions({ queryKey: ["tasks"], queryFn: async () => [] });
```

```tsx apps/web/src/features/task/task-list.tsx
import { tasksQuery } from "#/features/task/task-queries.ts";
import { useSuspenseQuery } from "#/lib/query.ts";

export function TaskList() {
  const { data } = useSuspenseQuery(tasksQuery);
  return <p>{data.length}</p>;
}
```
