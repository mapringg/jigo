import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

test("async callback props and server function props end in Action", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-actions.ts":
      '"use server";\nexport async function saveTaskAction() {\n  await Promise.resolve();\n}\n',
    "apps/web/src/features/task/task-button.tsx": [
      'import { saveTaskAction } from "#/features/task/task-actions.ts";',
      "type ButtonProps = { onSave: () => Promise<void>; saveAction: () => Promise<void>; onClick: () => void };",
      "export function TaskButton({ onSave }: ButtonProps) {",
      "  return <form action={saveTaskAction}><button formAction={onSave} /></form>;",
      "}",
      "export function TaskForm({ onSubmit }: { onSubmit: () => Promise<void> }) {",
      "  return <TaskButton onSave={saveTaskAction} saveAction={onSubmit} onClick={() => {}} />;",
      "}",
      "",
    ].join("\n"),
  });
  deepEqual(
    only(result, "no-plain-action-props").map((item) => item.message),
    [
      "Rename onSave to saveAction, so callers know it is async and run it in a transition.",
      "Rename onSubmit to submitAction, so callers know it is async and run it in a transition.",
      "Rename onSave to saveAction, so callers know it is async and run it in a transition.",
    ],
  );
});

test("no-plain-action-props fails the bad example and passes the good one", (t) =>
  examples(t, "no-plain-action-props", {
    bad: {
      "apps/web/src/features/task/task-button.tsx": `type TaskButtonProps = { onSave: () => Promise<void> };
  
  export function TaskButton({ onSave }: TaskButtonProps) {
    return <button formAction={onSave}>Save</button>;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-button.tsx": `type TaskButtonProps = { saveAction: () => Promise<void> };
  
  export function TaskButton({ saveAction }: TaskButtonProps) {
    return <button formAction={saveAction}>Save</button>;
  }
  `,
    },
  }));
