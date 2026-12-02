import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint } from "./lint.mjs";

const RULES = new Set([
  "import(no-namespace)",
  "unicorn(no-useless-undefined)",
  "unicorn(prefer-top-level-await)",
  "vitest(no-standalone-expect)",
]);

test("zod schemas and vitest fixtures pass the built-ins that clashed with them", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-params.ts":
      'import * as z from "zod";\n\nexport const taskParams = z.object({ q: z.catch(z.optional(z.string()), undefined), sort: z.enum(["-updated-at"]).catch("-updated-at") });\n',
    "apps/web/src/features/task/task-mini.ts":
      'import * as z from "zod/mini";\n\nexport const taskMini = z.object({ q: z.optional(z.string()) });\n',
    "apps/web/src/features/task/task.fixture.ts":
      'import { test as base } from "vitest";\n\nexport const test = base.extend<{ value: number }>({ value: async (_context, use) => { await use(1); } });\n',
    "apps/web/src/features/task/task-fixture.test.ts":
      'import { expect } from "vitest";\n\nimport { test } from "./task.fixture.ts";\n\ntest("reads the fixture", ({ value }) => {\n  expect.assertions(1);\n  expect(value).toBe(1);\n});\n',
    "apps/web/src/features/task/task-other.ts":
      'import * as path from "node:path";\n\nexport const join = (part: string) => path.join(part);\nexport const none = () => {\n  return undefined;\n};\n',
    "apps/web/src/features/task/task-loose.test.ts": 'import { expect } from "vitest";\n\nexpect(1).toBe(1);\n',
  });
  deepEqual(
    result
      .filter((item) => RULES.has(item.rule))
      .map((item) => `${item.file} ${item.rule}`)
      .toSorted(),
    [
      "apps/web/src/features/task/task-loose.test.ts vitest(no-standalone-expect)",
      "apps/web/src/features/task/task-other.ts import(no-namespace)",
      "apps/web/src/features/task/task-other.ts unicorn(no-useless-undefined)",
    ],
  );
});
