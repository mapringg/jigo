import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("handlers read input only through v()", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unvalidated-input"), [
    "apps/api/src/features/users/routes.ts: Validate with v() from #/lib/validate and read the input with c.req.valid().",
  ]);
});

test("no-unvalidated-input fails the bad example and passes the good one", (t) =>
  examples(t, "no-unvalidated-input", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  
  export const tasks = factory.createApp().post("/", describeRoute({}), async (c) => c.json(await c.req.json(), 201));
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { createTaskSchema } from "#/features/tasks/schema.ts";
  import { v } from "#/lib/validate.ts";
  
  export const tasks = factory
    .createApp()
    .post("/", describeRoute({}), v("json", createTaskSchema), async (c) => c.json(c.req.valid("json"), 201));
  `,
    },
  }));
