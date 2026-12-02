# jigo/no-url-search-params

Search params parsed by one schema stay typed and consistent across the app.

## ❌ Bad

```ts apps/web/src/features/task/task-filter.ts
export const keyword = (search: string) => new URLSearchParams(search).get("q") ?? "";
```

## ✅ Good

```ts apps/web/src/features/task/task-params.ts
import * as z from "zod/mini";

const taskParamsSchema = z.object({ q: z.optional(z.string()) });

export const parseTaskParams = (search: string) =>
  taskParamsSchema.parse({ q: new URLSearchParams(search).get("q") ?? undefined });
```

```ts apps/web/src/features/task/task-filter.ts
import { parseTaskParams } from "#/features/task/task-params.ts";

export const keyword = (search: string) => parseTaskParams(search).q ?? "";
```
