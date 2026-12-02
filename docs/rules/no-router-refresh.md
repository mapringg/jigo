# jigo/no-router-refresh

Server Actions update the cache, so client code never refetches the whole route.

## ❌ Bad

```tsx apps/web/src/features/task/task-reload.tsx
import { useRouter } from "next/navigation";

export function TaskReload() {
  const navigation = useRouter();
  return <button onClick={() => navigation.refresh()}>Reload</button>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-reload.tsx
import { saveTaskAction } from "#/features/task/task-actions.ts";

export function TaskReload() {
  return <form action={saveTaskAction} />;
}
```
