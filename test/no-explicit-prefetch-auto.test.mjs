import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks Link aliases, JSX expressions and route exports", (t) => {
  const result = lint(t, {
    "apps/web/src/app/page.tsx":
      'import Go from "next/link"; export const prefetch="auto"; const link=<Go prefetch={"auto"}/>;',
    "apps/web/src/features/task/task.tsx": 'const view=<Widget prefetch="auto"/>; const link=<Link prefetch={false}/>;',
  });
  deepEqual(ruleFiles(result, "no-explicit-prefetch-auto"), ["apps/web/src/app/page.tsx", "apps/web/src/app/page.tsx"]);
});

test("no-explicit-prefetch-auto fails the bad example and passes the good one", (t) =>
  examples(t, "no-explicit-prefetch-auto", {
    bad: {
      "apps/web/src/features/task/task.tsx": `export const Task = () => <Link href="/tasks" prefetch="auto" />;
  `,
    },
    good: {
      "apps/web/src/features/task/task.tsx": `export const Task = () => <Link href="/tasks" />;
  `,
    },
  }));
