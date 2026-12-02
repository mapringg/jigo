# jigo/no-direct-query

One query module sets the client defaults every feature shares.

## ❌ Bad

```ts apps/web/src/features/task/task-list.ts
import { useSuspenseQuery } from "@tanstack/react-query";

export const useTasks = useSuspenseQuery;
```

## ✅ Good

```ts apps/web/src/lib/query.ts
export { useSuspenseQuery } from "@tanstack/react-query";
```
