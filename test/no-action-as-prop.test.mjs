import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks imported bindings without following shadowed names", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      'import { save as submit } from "./task-actions.ts"; export const view=<Form action={submit}/>; function Inner(submit){ return <Form action={submit}/>; }',
    "apps/web/src/components/list.tsx":
      '"use client"; import { save } from "./task-actions"; export const view=<Form action={save}/>;',
  });
  deepEqual(ruleFiles(result, "no-action-as-prop"), ["apps/web/src/features/task/task.tsx"]);
});

test("no-action-as-prop fails the bad example and passes the good one", (t) =>
  examples(t, "no-action-as-prop", {
    bad: {
      "apps/web/src/features/task/task.tsx": `import { save } from "./task-actions";
  export const Task = () => <Editor saveAction={save} />;
  `,
    },
    good: {
      "apps/web/src/features/task/task.tsx": `"use client";
  import { save } from "./task-actions";
  export const Editor = () => <form action={save} />;
  `,
    },
  }));
