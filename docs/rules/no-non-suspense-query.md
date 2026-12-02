# jigo/no-non-suspense-query

Suspense queries keep loading and error states in boundaries, not in every component.

## ❌ Bad

```tsx apps/web/src/features/task/task-list.tsx
import { useQuery } from "@tanstack/react-query";

import { tasksQuery } from "#/features/task/task-queries.ts";

export function TaskList() {
  const { data, isPending } = useQuery(tasksQuery);
  if (isPending) return <p>Loading</p>;
  return <p>{data?.length}</p>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-list.tsx
import { tasksQuery } from "#/features/task/task-queries.ts";
import { useSuspenseQuery } from "#/lib/query.ts";

export function TaskList() {
  const { data } = useSuspenseQuery(tasksQuery);
  return <p>{data.length}</p>;
}
```
