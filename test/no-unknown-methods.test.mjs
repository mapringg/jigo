import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("routes use only get, post, patch and delete", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unknown-methods"), [
    "apps/api/src/features/files/routes.ts: Register each route with get, post, patch or delete.",
    "apps/api/src/features/files/routes.ts: Register each route with get, post, patch or delete.",
    "apps/api/src/features/files/routes.ts: Register each route with get, post, patch or delete.",
  ]);
});

test("no-unknown-methods fails the bad example and passes the good one", (t) =>
  examples(t, "no-unknown-methods", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().put("/:id", factory.defineHandler({ param: taskIdSchema })(async (c) => c.body(null, 204)));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().patch("/:id", factory.defineHandler({ param: taskIdSchema })(async (c) => c.body(null, 204)));
`,
    },
  }));
