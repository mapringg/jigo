import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, ruleFiles, examples } from "./lint.mjs";

test("utc day slice rule bans days cut from an ISO string outside the format module", (t) => {
  const result = lint(t, {
    "apps/api/src/features/sales/slice.ts": "export const day = (time: Date) => time.toISOString().slice(0, 10);\n",
    "apps/api/src/features/sales/substring.ts":
      "export const day = (time: Date) => time.toISOString().substring(0, 10);\n",
    "apps/api/src/features/sales/split.ts": 'export const day = (time: Date) => time.toISOString().split("T")[0];\n',
    "apps/api/src/features/sales/now.ts": "export const today = () => new Date().toISOString().slice(0, 10);\n",
    "apps/api/src/features/sales/pair.ts":
      'export const day = (time: Date) => {\n  const [date] = time.toISOString().split("T");\n  return date;\n};\n',
  });
  deepEqual(ruleFiles(result, "no-utc-day-slice"), [
    "apps/api/src/features/sales/now.ts",
    "apps/api/src/features/sales/pair.ts",
    "apps/api/src/features/sales/slice.ts",
    "apps/api/src/features/sales/split.ts",
    "apps/api/src/features/sales/substring.ts",
  ]);
});

test("utc day slice rule allows the format module and other slices", (t) => {
  const result = lint(t, {
    "apps/api/src/lib/format.ts": "export const utcDay = (time: Date) => time.toISOString().slice(0, 10);\n",
    "apps/api/src/features/sales/stamp.ts": "export const stamp = (time: Date) => time.toISOString().slice(0, 19);\n",
    "apps/api/src/features/sales/name.ts": "export const short = (name: string) => name.slice(0, 10);\n",
    "apps/api/src/features/sales/clock.ts": 'export const clock = (time: Date) => time.toISOString().split("T")[1];\n',
  });
  deepEqual(ruleFiles(result, "no-utc-day-slice"), []);
});

test("no-utc-day-slice fails the bad example and passes the good one", (t) =>
  examples(t, "no-utc-day-slice", {
    bad: {
      "apps/api/src/features/sales/sales-day.ts": `export const purchasedOn = (time: Date) => time.toISOString().slice(0, 10);
  `,
    },
    good: {
      "apps/api/src/features/sales/sales-day.ts": `import { localDay } from "#/lib/format.ts";
  
  export const purchasedOn = (time: Date) => localDay(time);
  `,
    },
  }));
