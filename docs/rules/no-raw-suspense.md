# jigo/no-raw-suspense

One Section boundary gives every streamed part the same fallback and error handling.

## ❌ Bad

```tsx apps/web/src/app/tasks/page.tsx
import { Suspense } from "react";

import { TaskList } from "#/features/task/task-list.tsx";

export default function Page() {
  return (
    <Suspense fallback={<p>Loading</p>}>
      <TaskList />
    </Suspense>
  );
}
```

## ✅ Good

```tsx apps/web/src/app/tasks/page.tsx
import { Section } from "#/components/boundary/section.tsx";
import { TaskList } from "#/features/task/task-list.tsx";

export default function Page() {
  return (
    <Section fallback={<p>Loading</p>}>
      <TaskList />
    </Section>
  );
}
```
