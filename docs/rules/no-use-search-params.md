# jigo/no-use-search-params

Reading search params on the server avoids client bailouts and keeps pages static.

## ❌ Bad

```ts apps/web/src/features/task/task-view.ts
import { useSearchParams } from "next/navigation";

export const useTaskSearch = useSearchParams;
```

## ✅ Good

```ts apps/web/src/lib/next-route-params.ts
import { useSearchParams } from "next/navigation";

export const useTaskSearch = useSearchParams;
```
