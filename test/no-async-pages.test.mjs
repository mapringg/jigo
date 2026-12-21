import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint, examples } from "./lint.mjs";

test("next-routes keeps pages and layouts synchronous with typed props", (t) => {
  const result = lint(t, {
    "apps/web/src/app/(app)/tasks/page.tsx":
      'export default function Page(props: PageProps<"/tasks">) { return props.params; }\n',
    "apps/web/src/app/(app)/layout.tsx":
      'export default function Layout({ children }: LayoutProps<"/">) { return children; }\n',
    "apps/web/src/app/(app)/async/page.tsx": "export default async function Page() { return null; }\n",
    "apps/web/src/app/(app)/untyped/page.tsx":
      "export default function Page(props: { id: string }) { return props.id; }\n",
    "apps/web/src/app/(app)/top/page.tsx":
      "const data = await Promise.resolve(1);\nexport default function Page() { return data; }\n",
    "apps/web/src/app/(app)/error.tsx": "export default function Error() { return null; }\n",
  });
  deepEqual(filesWith(result, "no-async-pages"), [
    "apps/web/src/app/(app)/async/page.tsx",
    "apps/web/src/app/(app)/top/page.tsx",
    "apps/web/src/app/(app)/untyped/page.tsx",
  ]);
});

test("no-async-pages fails the bad example and passes the good one", (t) =>
  examples(t, "no-async-pages", {
    bad: {
      "apps/web/src/app/tasks/page.tsx": `import { getTasks } from "#/features/task/task.server.ts";
  
  export default async function Page() {
    const tasks = await getTasks();
    return <p>{tasks.length}</p>;
  }
  `,
    },
    good: {
      "apps/web/src/app/tasks/page.tsx": `import { Section } from "#/components/boundary/section.tsx";
  import { TaskList } from "#/features/task/task-list.tsx";
  import { getTasks } from "#/features/task/task.server.ts";
  
  export default function Page({ searchParams }: PageProps<"/tasks">) {
    return (
      <Section fallback={<p>Loading</p>}>
        <TaskList tasks={getTasks(searchParams)} />
      </Section>
    );
  }
  `,
      "apps/web/src/features/task/task-list.tsx": `import { use } from "react";
  
  import type { Task } from "#/features/task/task.server.ts";
  
  export function TaskList({ tasks }: { tasks: Promise<Task[]> }) {
    return <p>{use(tasks).length}</p>;
  }
  `,
    },
  }));
