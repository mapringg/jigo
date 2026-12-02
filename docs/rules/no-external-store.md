# jigo/no-external-store

A store hook belongs next to its store in src/lib, not in every component.

## ❌ Bad

```tsx apps/web/src/features/task/task-online.tsx
import { useSyncExternalStore } from "react";

export const useOnline = () =>
  useSyncExternalStore(
    () => () => 1,
    () => navigator.onLine,
  );
```

## ✅ Good

```ts apps/web/src/lib/online.ts
import { useSyncExternalStore } from "react";

export const useOnline = () =>
  useSyncExternalStore(
    () => () => 1,
    () => navigator.onLine,
  );
```
