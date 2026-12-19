import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles } from "./lint.mjs";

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
