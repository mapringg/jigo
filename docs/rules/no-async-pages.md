# jigo/no-async-pages

Synchronous pages stream each section on its own instead of blocking the whole route.

## ❌ Bad

```tsx apps/web/src/app/page.tsx
export default async function Page() {
  const tasks = await fetchTasks();
  return <main>{tasks.length}</main>;
}
```

## ✅ Good

```tsx apps/web/src/app/page.tsx
import { TaskList } from "#/features/task/task-list.tsx";

export default function Page() {
  return <TaskList />;
}
```
