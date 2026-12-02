# jigo/no-direct-query

One query module sets the client defaults every feature shares.

## ❌ Bad

```ts apps/web/src/features/task/task-queries.ts
import { queryOptions } from "@tanstack/react-query";

export const tasksQuery = queryOptions({ queryKey: ["tasks"], queryFn: async () => [] });
```

## ✅ Good

```ts apps/web/src/lib/query.ts
import { QueryClient } from "@tanstack/react-query";

export { queryOptions, useSuspenseQuery } from "@tanstack/react-query";

export const makeQueryClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
```

```ts apps/web/src/features/task/task-queries.ts
import { queryOptions } from "#/lib/query.ts";

export const tasksQuery = queryOptions({ queryKey: ["tasks"], queryFn: async () => [] });
```
