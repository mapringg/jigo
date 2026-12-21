import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks root pages and nested layouts, allowing types and translations", (t) => {
  const result = lint(t, {
    "apps/web/src/app/page.tsx":
      'import { load } from "./task.server.ts"; import type { Task } from "./task.server"; import "#/lib/i18n.server";',
    "apps/web/src/app/tasks/layout.tsx": 'import("#/features/task/task-queries.ts");',
    "apps/web/src/features/task/task.tsx": 'import "./task-queries";',
  });
  deepEqual(ruleFiles(result, "no-page-read-imports"), [
    "apps/web/src/app/page.tsx",
    "apps/web/src/app/tasks/layout.tsx",
  ]);
});

test("no-page-read-imports fails the bad example and passes the good one", (t) =>
  examples(t, "no-page-read-imports", {
    bad: {
      "apps/web/src/app/tasks/page.tsx": `import { loadTasks } from "#/features/task/task.server";
  `,
    },
    good: {
      "apps/web/src/app/tasks/page.tsx": `import { TaskList } from "#/features/task/task-list";
  export default function Page() {
    return <TaskList />;
  }
  `,
    },
  }));
