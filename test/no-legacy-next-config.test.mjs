import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("checks only legacy experimental flags in Next config", (t) => {
  const result = lint(t, {
    "apps/web/next.config.mjs": 'export default {experimental:{ppr:true, "dynamicIO":true,useCache:false,other:true}};',
    "apps/web/src/features/task/task.tsx": "const config={experimental:{ppr:true}};",
  });
  deepEqual(ruleFiles(result, "no-legacy-next-config"), [
    "apps/web/next.config.mjs",
    "apps/web/next.config.mjs",
    "apps/web/next.config.mjs",
  ]);
});

test("no-legacy-next-config fails the bad example and passes the good one", (t) =>
  examples(t, "no-legacy-next-config", {
    bad: {
      "apps/web/next.config.ts": `export default { experimental: { ppr: true } };
  `,
    },
    good: {
      "apps/web/next.config.ts": `export default { cacheComponents: true };
  `,
    },
  }));
