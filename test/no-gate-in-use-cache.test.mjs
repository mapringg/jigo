import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks file and function cache scopes while allowing unrelated methods", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      '"use cache"; import { prefetch as gate } from "next/cache"; async function read(){ await gate(); }',
    "apps/web/src/components/list.tsx":
      'async function read(){ "use cache: private"; await navigation(); await client.prefetch(); }',
    "apps/web/src/app/page.tsx": "async function page(){await navigation();}",
  });
  deepEqual(ruleFiles(result, "no-gate-in-use-cache"), [
    "apps/web/src/components/list.tsx",
    "apps/web/src/features/task/task.tsx",
  ]);
});

test("no-gate-in-use-cache fails the bad example and passes the good one", (t) =>
  examples(t, "no-gate-in-use-cache", {
    bad: {
      "apps/web/src/features/task/task.server.ts": `export async function load() {
    "use cache: private";
    await navigation();
    return read();
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task.server.ts": `export async function load() {
    "use cache: private";
    return read();
  }
  `,
    },
  }));
