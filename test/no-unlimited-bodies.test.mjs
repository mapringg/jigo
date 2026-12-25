import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("form uploads need bodyLimit", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unlimited-bodies"), [
    "apps/api/src/features/files/routes.ts: Add bodyLimit({ maxSize }) before the handler: factory.defineHandler({ form })(bodyLimit({ maxSize }), async (c, { form }) => ...).",
  ]);
});

test("no-unlimited-bodies fails the bad example and passes the good one", (t) =>
  examples(t, "no-unlimited-bodies", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().post("/", factory.defineHandler({ form: uploadSchema })(async (c) => c.body(null, 204)));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().post("/", factory.defineHandler({ form: uploadSchema })(bodyLimit({ maxSize: 5_000_000 }), async (c) => c.body(null, 204)));
`,
    },
  }));
