import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles } from "./lint.mjs";

test("checks imported bindings without following shadowed names", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      'import { save as submit } from "./task-actions.ts"; export const view=<Form action={submit}/>; function Inner(submit){ return <Form action={submit}/>; }',
    "apps/web/src/components/list.tsx":
      '"use client"; import { save } from "./task-actions"; export const view=<Form action={save}/>;',
  });
  deepEqual(ruleFiles(result, "no-action-as-prop"), ["apps/web/src/features/task/task.tsx"]);
});
