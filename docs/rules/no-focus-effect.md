# jigo/no-focus-effect

TanStack Query already refetches on focus, so focus effects duplicate that work.

## ❌ Bad

```ts apps/mobile/src/features/task/task-refresh.ts
import { useFocusEffect } from "expo-router";

export const useRefresh = useFocusEffect;
```

## ✅ Good

```ts apps/mobile/src/features/task/task-refresh.ts
import { useSuspenseQuery } from "#/lib/query";

export const useRefresh = useSuspenseQuery;
```
