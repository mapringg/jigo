import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("Routes own loading boundaries so features can stream independently", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-page.tsx":
      "export function TasksPage() { return <Section fallback={<Skeleton />}><Tasks /></Section>; }",
    "apps/web/src/features/task/task-page.test.tsx":
      "export function TasksPage() { return <Section fallback={<Skeleton />}><Tasks /></Section>; }",
    "apps/liff/src/features/task/task-page.tsx":
      "export function TasksPage() { return <Section fallback={<Skeleton />}><Tasks /></Section>; }",
    "apps/web/src/features/task/task-dialog.tsx": "<Section/>",
    "apps/web/src/features/task/task-modal.tsx": "<Suspense/>",
    "apps/web/src/features/task/list.tsx": '"use client"; <Section/>',
    "apps/web/src/features/task/chart-page.tsx": '"use client"; <Suspense/>',
    "apps/web/src/features/task/report.tsx": "<OrderedReveal><Section/></OrderedReveal>",
    "apps/web/src/app/page.tsx": "<Section/>",
  });
  deepEqual(ruleFiles(result, "no-section-in-features"), [
    "apps/web/src/features/task/chart-page.tsx",
    "apps/web/src/features/task/task-page.tsx",
  ]);
});

test("no-section-in-features fails the bad example and passes the good one", (t) =>
  examples(t, "no-section-in-features", {
    bad: {
      "apps/web/src/features/task/task-page.tsx": `export function TasksPage() {
    return (
      <Section fallback={<Skeleton />}>
        <Tasks />
      </Section>
    );
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-page.tsx": `export function TasksPage() {
    return <Tasks />;
  }
  `,
    },
  }));
