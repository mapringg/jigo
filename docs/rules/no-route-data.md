# jigo/no-route-data

Routes compose features; data loading lives in the feature component that shows it.

## ❌ Bad

```tsx apps/web/src/app/page.tsx
import { tasks } from "#/features/task/task-data.server";

export default function Page() {
  return tasks;
}
```

## ✅ Good

```tsx apps/web/src/app/page.tsx
import { TaskList } from "#/features/task/task-list";

export default function Page() {
  return <TaskList />;
}
```
