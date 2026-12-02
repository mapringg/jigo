# jigo/no-external-store

A store hook belongs next to its store in src/lib, not in every component.

## ❌ Bad

```tsx apps/web/src/features/task/task-status.tsx
import { useSyncExternalStore } from "react";

export function TaskStatus() {
  const online = useSyncExternalStore(
    (notify) => {
      addEventListener("online", notify);
      return () => removeEventListener("online", notify);
    },
    () => navigator.onLine,
  );
  return <p>{online ? "Online" : "Offline"}</p>;
}
```

## ✅ Good

```ts apps/web/src/lib/online.ts
import { useSyncExternalStore } from "react";

const subscribe = (notify: () => void) => {
  addEventListener("online", notify);
  return () => removeEventListener("online", notify);
};

export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);
```

```tsx apps/web/src/features/task/task-status.tsx
import { useOnline } from "#/lib/online.ts";

export function TaskStatus() {
  return <p>{useOnline() ? "Online" : "Offline"}</p>;
}
```
