# jigo/no-detached-skeleton

A skeleton exported beside its component changes with it, so loading states keep the same shape.

## ❌ Bad

```tsx apps/web/src/app/page.tsx
import { Section } from "#/components/boundary/section.tsx";
import { Spinner } from "#/components/ui/spinner.tsx";
import { TaskList } from "#/features/task/task-list.tsx";

export default function Page() {
  return (
    <Section fallback={<Spinner />}>
      <TaskList />
    </Section>
  );
}
```

## ✅ Good

```tsx apps/web/src/app/page.tsx
import { Section } from "#/components/boundary/section.tsx";
import { TaskList, TaskListSkeleton } from "#/features/task/task-list.tsx";

export default function Page() {
  return (
    <Section fallback={<TaskListSkeleton />}>
      <TaskList />
    </Section>
  );
}
```
