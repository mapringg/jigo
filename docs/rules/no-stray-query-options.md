# jigo/no-stray-query-options

Keeping query keys in one -queries.ts file per feature makes invalidation findable.

## ❌ Bad

```ts apps/web/src/features/task/task-list.ts
import { queryOptions } from "#/lib/query";

export const tasks = queryOptions;
```

## ✅ Good

```ts apps/web/src/features/task/task-queries.ts
import { queryOptions } from "#/lib/query";

export const tasks = queryOptions;
```
