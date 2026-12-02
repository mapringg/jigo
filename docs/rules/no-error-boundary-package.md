# jigo/no-error-boundary-package

Next's catchError keeps retry and redirects working, so Section owns error handling.

## ❌ Bad

```tsx apps/web/src/features/task/task-panel.tsx
import { ErrorBoundary } from "react-error-boundary";

import { TaskList } from "#/features/task/task-list.tsx";

export function TaskPanel() {
  return (
    <ErrorBoundary fallback={<p>Something went wrong</p>}>
      <TaskList />
    </ErrorBoundary>
  );
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-panel.tsx
import { Section } from "#/components/boundary/section.tsx";
import { TaskList, TaskListSkeleton } from "#/features/task/task-list.tsx";

export function TaskPanel() {
  return (
    <Section fallback={<TaskListSkeleton />}>
      <TaskList />
    </Section>
  );
}
```
