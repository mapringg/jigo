# jigo/no-use-search

Search params parsed by one schema stay typed and consistent across the app.

## ❌ Bad

```ts apps/liff/src/features/task/task-view.ts
import { useSearch } from "@tanstack/react-router";

export const useTaskSearch = useSearch;
```

## ✅ Good

```ts apps/liff/src/features/task/task-params.ts
import { useSearch } from "@tanstack/react-router";

export const useTaskSearch = useSearch;
```
