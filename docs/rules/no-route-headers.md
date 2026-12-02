# jigo/no-route-headers

Reading headers in a route makes the whole page dynamic; a section can stream it.

## ❌ Bad

```tsx apps/web/src/app/page.tsx
import { headers } from "next/headers";

export default async function Page() {
  return (await headers()).get("host");
}
```

## ✅ Good

```tsx apps/web/src/app/page.tsx
import { TaskList } from "#/features/task/task-list";

export default function Page() {
  return <TaskList />;
}
```
