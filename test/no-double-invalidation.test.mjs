import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("separates action scopes and resolves cache aliases", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      '"use server"; import {refresh as reload,revalidateTag} from "next/cache"; export async function save(){reload();revalidateTag(tag,"max");}',
    "apps/web/src/components/list.tsx":
      '"use server"; export async function save(){refresh();} export async function edit(){updateTag(tag); const nested=()=>refresh();}',
    "apps/web/src/app/page.tsx": 'async function run(){"use server"; updateTag(tag); refresh();}',
  });
  deepEqual(ruleFiles(result, "no-double-invalidation"), [
    "apps/web/src/app/page.tsx",
    "apps/web/src/features/task/task.tsx",
  ]);
});

test("no-double-invalidation fails the bad example and passes the good one", (t) =>
  examples(t, "no-double-invalidation", {
    bad: {
      "apps/web/src/features/task/task-actions.ts": `"use server";
  import { refresh, updateTag } from "next/cache";
  export async function save() {
    updateTag(taskTag);
    refresh();
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-actions.ts": `"use server";
  import { updateTag } from "next/cache";
  export async function save() {
    updateTag(taskTag);
  }
  `,
    },
  }));
