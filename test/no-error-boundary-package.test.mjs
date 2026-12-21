import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint, examples } from "./lint.mjs";

test("Next apps catch errors with Section instead of react-error-boundary", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-panel.tsx":
      'import { ErrorBoundary } from "react-error-boundary";\nexport const Panel = ErrorBoundary;\n',
    "apps/liff/src/features/task/task-panel.tsx":
      'import { ErrorBoundary } from "react-error-boundary";\nexport const Panel = ErrorBoundary;\n',
  });
  deepEqual(filesWith(result, "no-error-boundary-package"), ["apps/web/src/features/task/task-panel.tsx"]);
});

test("no-error-boundary-package fails the bad example and passes the good one", (t) =>
  examples(t, "no-error-boundary-package", {
    bad: {
      "apps/web/src/features/task/task-panel.tsx": `import { ErrorBoundary } from "react-error-boundary";
  
  import { TaskList } from "#/features/task/task-list.tsx";
  
  export function TaskPanel() {
    return (
      <ErrorBoundary fallback={<p>Something went wrong</p>}>
        <TaskList />
      </ErrorBoundary>
    );
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-panel.tsx": `import { Section } from "#/components/boundary/section.tsx";
  import { TaskList, TaskListSkeleton } from "#/features/task/task-list.tsx";
  
  export function TaskPanel() {
    return (
      <Section fallback={<TaskListSkeleton />}>
        <TaskList />
      </Section>
    );
  }
  `,
    },
  }));
