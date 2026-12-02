# jigo/no-use-search-params

Reading search params on the server avoids client bailouts and keeps pages static.

## ❌ Bad

```tsx apps/web/src/features/task/task-filter.tsx
"use client";

import { useSearchParams } from "next/navigation";

export function TaskFilter() {
  return <p>{useSearchParams().get("q")}</p>;
}
```

## ✅ Good

```tsx apps/web/src/app/tasks/page.tsx
import { Section } from "#/components/boundary/section.tsx";
import { TaskFilter } from "#/features/task/task-filter.tsx";
import { parseTaskParams } from "#/features/task/task-params.ts";

export default function Page({ searchParams }: PageProps<"/tasks">) {
  return (
    <Section fallback={null}>
      <TaskFilter params={searchParams.then(parseTaskParams)} />
    </Section>
  );
}
```

```tsx apps/web/src/features/task/task-filter.tsx
import { use } from "react";

import type { TaskParams } from "#/features/task/task-params.ts";

export function TaskFilter({ params }: { params: Promise<TaskParams> }) {
  return <p>{use(params).q}</p>;
}
```
