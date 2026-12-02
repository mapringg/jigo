# jigo/no-custom-params

One vocabulary for search params keeps URLs and filters consistent across features.

## ❌ Bad

```ts apps/web/src/features/task/task-params.ts
import { z } from "zod";

export const taskParams = z.object({ keyword: z.string(), sortBy: z.string() });
```

## ✅ Good

```ts apps/web/src/features/task/task-params.ts
import { z } from "zod";

export const taskParams = z.object({ q: z.string(), sort: z.string() });
```
