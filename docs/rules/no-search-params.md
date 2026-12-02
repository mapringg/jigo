# jigo/no-search-params

Search params parsed by one schema stay typed and consistent across the app.

## ❌ Bad

```ts apps/web/src/features/task/task-filter.ts
export const keyword = (url: URL) => url.searchParams.get("q") ?? "";
```

## ✅ Good

```ts apps/web/src/features/task/task-params.ts
import * as z from "zod/mini";

const taskParamsSchema = z.object({ q: z.optional(z.string()) });

export const parseTaskParams = (url: URL) => taskParamsSchema.parse({ q: url.searchParams.get("q") ?? undefined });
```

```ts apps/web/src/features/task/task-filter.ts
import { parseTaskParams } from "#/features/task/task-params.ts";

export const keyword = (url: URL) => parseTaskParams(url).q ?? "";
```
