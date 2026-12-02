# jigo/no-async-pages

Synchronous pages stream each section on its own instead of blocking the whole route.

## ❌ Bad

```tsx apps/web/src/app/tasks/page.tsx
import { getTasks } from "#/features/task/task.server.ts";

export default async function Page() {
  const tasks = await getTasks();
  return <p>{tasks.length}</p>;
}
```

## ✅ Good

```tsx apps/web/src/app/tasks/page.tsx
import { Section } from "#/components/boundary/section.tsx";
import { TaskList } from "#/features/task/task-list.tsx";
import { getTasks } from "#/features/task/task.server.ts";

export default function Page({ searchParams }: PageProps<"/tasks">) {
  return (
    <Section fallback={<p>Loading</p>}>
      <TaskList tasks={getTasks(searchParams)} />
    </Section>
  );
}
```

```tsx apps/web/src/features/task/task-list.tsx
import { use } from "react";

import type { Task } from "#/features/task/task.server.ts";

export function TaskList({ tasks }: { tasks: Promise<Task[]> }) {
  return <p>{use(tasks).length}</p>;
}
```
