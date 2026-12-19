# jigo/no-page-read-imports

Section components own reads so route shells can render immediately.

## ❌ Bad

```tsx apps/web/src/app/tasks/page.tsx
import { loadTasks } from "#/features/task/task.server";
```

## ✅ Good

```tsx apps/web/src/app/tasks/page.tsx
import { TaskList } from "#/features/task/task-list";
export default function Page() {
  return <TaskList />;
}
```
