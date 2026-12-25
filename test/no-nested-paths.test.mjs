import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("paths allow one sub-resource and nothing deeper", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-nested-paths"), [
    "apps/api/src/features/files/routes.ts: Write the route path as a string literal.",
    "apps/api/src/features/users/routes.ts: Use /, /:id, /<kebab-name> or GET and POST /:id/<kebab-name> as the path.",
  ]);
});

test("no-nested-paths fails the bad example and passes the good one", (t) =>
  examples(t, "no-nested-paths", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().get("/:id/comments/:commentId", factory.defineHandler({ param: taskIdSchema, response: taskListSchema })(async () => []));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().get("/:id/comments", factory.defineHandler({ param: taskIdSchema, response: taskListSchema })(async () => []));
`,
    },
  }));
