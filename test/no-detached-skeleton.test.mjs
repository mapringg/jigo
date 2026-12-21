import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

test("a Section fallback comes from its child's module or that module's -skeleton sibling", (t) => {
  const result = lint(t, {
    "apps/web/src/app/page.tsx": [
      'import { Section } from "#/components/boundary/section.tsx";',
      'import { Spinner } from "#/components/ui/spinner.tsx";',
      'import { TaskList, TaskListSkeleton } from "#/features/task/task-list.tsx";',
      'import { NoteList } from "#/features/note/note-list.tsx";',
      'import { NoteListSkeleton } from "#/features/note/note-list-skeleton.tsx";',
      "export default function Page() {",
      "  return (",
      "    <main>",
      "      <Section fallback={<TaskListSkeleton />}>",
      "        <TaskList />",
      "      </Section>",
      "      <Section fallback={<NoteListSkeleton />}>",
      "        <NoteList />",
      "      </Section>",
      "      <Section fallback={<Spinner />}>",
      "        <TaskList />",
      "      </Section>",
      "    </main>",
      "  );",
      "}",
      "",
    ].join("\n"),
  });
  deepEqual(
    only(result, "no-detached-skeleton").map((item) => item.message),
    ["Export Spinner from #/features/task/task-list-skeleton.tsx, beside TaskList, and use it as this fallback."],
  );
});

test("no-detached-skeleton fails the bad example and passes the good one", (t) =>
  examples(t, "no-detached-skeleton", {
    bad: {
      "apps/web/src/app/page.tsx": `import { Section } from "#/components/boundary/section.tsx";
  import { Spinner } from "#/components/ui/spinner.tsx";
  import { TaskList } from "#/features/task/task-list.tsx";
  
  export default function Page() {
    return (
      <Section fallback={<Spinner />}>
        <TaskList />
      </Section>
    );
  }
  `,
    },
    good: {
      "apps/web/src/app/page.tsx": `import { Section } from "#/components/boundary/section.tsx";
  import { TaskListSkeleton } from "#/features/task/task-list-skeleton.tsx";
  import { TaskList } from "#/features/task/task-list.tsx";
  
  export default function Page() {
    return (
      <Section fallback={<TaskListSkeleton />}>
        <TaskList />
      </Section>
    );
  }
  `,
      "apps/web/src/features/task/task-list-skeleton.tsx": `import { Skeleton } from "#/components/ui/skeleton.tsx";
  
  export function TaskListSkeleton() {
    return <Skeleton className="h-40" />;
  }
  `,
    },
  }));
