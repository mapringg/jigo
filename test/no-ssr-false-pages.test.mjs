import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("Keeping browser-only widgets in separate client files lets the server render the rest of the page", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-page.tsx":
      'import dynamic from "next/dynamic";\nconst Chart = dynamic(() => import("./chart"), { ssr: false });',
    "apps/web/src/features/task/task-page.test.tsx":
      'import dynamic from "next/dynamic";\nconst Chart = dynamic(() => import("./chart"), { ssr: false });',
    "apps/liff/src/features/task/task-page.tsx":
      'import dynamic from "next/dynamic";\nconst Chart = dynamic(() => import("./chart"), { ssr: false });',
    "apps/web/src/app/page.tsx": 'import lazy from "next/dynamic"; lazy(load,{...opts,"ssr":false})',
    "apps/web/src/app/tasks/page.tsx": 'import dynamic from "next/dynamic"; dynamic(load,{ssr:true})',
    "apps/web/src/app/layout.tsx": 'import dynamic from "other";dynamic(load,{ssr:false})',
    "apps/web/src/features/task/chart.tsx": "dynamic(load,{ssr:false})",
  });
  deepEqual(ruleFiles(result, "no-ssr-false-pages"), [
    "apps/web/src/app/page.tsx",
    "apps/web/src/features/task/task-page.tsx",
  ]);
});

test("no-ssr-false-pages fails the bad example and passes the good one", (t) =>
  examples(t, "no-ssr-false-pages", {
    bad: {
      "apps/web/src/features/task/task-page.tsx": `import dynamic from "next/dynamic";
  const Chart = dynamic(() => import("./chart"), { ssr: false });
  `,
    },
    good: {
      "apps/web/src/features/task/task-page.tsx": `import dynamic from "next/dynamic";
  const Chart = dynamic(() => import("./chart"));
  `,
    },
  }));
