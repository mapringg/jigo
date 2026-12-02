# jigo/no-use-search

Search params parsed by one schema stay typed and consistent across the app.

## ❌ Bad

```ts apps/liff/src/features/task/task-view.ts
import { useSearch } from "@tanstack/react-router";

export const useKeyword = () => useSearch({ strict: false }).q;
```

## ✅ Good

```ts apps/liff/src/features/task/task-params.ts
import { useSearch } from "@tanstack/react-router";

export const useTaskParams = () => useSearch({ from: "/tasks" });
```

```ts apps/liff/src/features/task/task-view.ts
import { useTaskParams } from "#/features/task/task-params.ts";

export const useKeyword = () => useTaskParams().q;
```
