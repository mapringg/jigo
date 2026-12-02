# jigo/no-non-suspense-query

Suspense queries keep loading and error states in boundaries, not in every component.

## ❌ Bad

```ts apps/web/src/features/task/task-list.ts
import { useQuery } from "@tanstack/react-query";

export const useTasks = useQuery;
```

## ✅ Good

```ts apps/web/src/features/task/task-list.ts
import { useSuspenseQuery } from "#/lib/query";

export const useTasks = useSuspenseQuery;
```
