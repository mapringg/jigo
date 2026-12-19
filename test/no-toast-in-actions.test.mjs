import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles } from "./lint.mjs";

test("checks toast aliases and permits type-only imports", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      '"use server"; import { toast as show } from "#/lib/feedback"; import type { Toast } from "sonner";',
    "apps/web/src/components/list.tsx": '"use client"; import { toast } from "sonner";',
  });
  deepEqual(ruleFiles(result, "no-toast-in-actions"), ["apps/web/src/features/task/task.tsx"]);
});
