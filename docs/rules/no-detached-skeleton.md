# jigo/no-detached-skeleton

A skeleton in a -skeleton file beside its component changes with it, so loading states keep the same shape.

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
import { TaskListSkeleton } from "#/features/task/task-list-skeleton.tsx";
import { TaskList } from "#/features/task/task-list.tsx";

export default function Page() {
  return (
    <Section fallback={<TaskListSkeleton />}>
      <TaskList />
    </Section>
  );
}
```

```tsx apps/web/src/features/task/task-list-skeleton.tsx
import { Skeleton } from "#/components/ui/skeleton.tsx";

export function TaskListSkeleton() {
  return <Skeleton className="h-40" />;
}
```
