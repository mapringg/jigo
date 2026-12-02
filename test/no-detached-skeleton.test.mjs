import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only } from "./lint.mjs";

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
