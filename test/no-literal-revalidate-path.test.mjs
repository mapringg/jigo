import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks static paths and respects local bindings", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      'import {revalidatePath as clear} from "next/cache"; clear(`/tasks`); clear(`/tasks/${id}`); clear(path);',
    "apps/web/src/components/list.tsx": 'function revalidatePath(path){} revalidatePath("/tasks");',
  });
  deepEqual(ruleFiles(result, "no-literal-revalidate-path"), ["apps/web/src/features/task/task.tsx"]);
});

test("no-literal-revalidate-path fails the bad example and passes the good one", (t) =>
  examples(t, "no-literal-revalidate-path", {
    bad: {
      "apps/web/src/features/task/task-actions.ts": `import { revalidatePath } from "next/cache";
  revalidatePath("/tasks");
  `,
    },
    good: {
      "apps/web/src/features/task/task-actions.ts": `import { revalidatePath } from "next/cache";
  revalidatePath(routes.tasks);
  `,
    },
  }));
