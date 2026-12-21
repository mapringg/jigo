import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("every route has describeRoute", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-undescribed-routes"), [
    "apps/api/src/features/notes/routes.ts: Add describeRoute with the response schemas from schema.ts to this route.",
    "apps/api/src/features/users/routes.ts: Add describeRoute with the response schemas from schema.ts to this route.",
  ]);
});

test("no-undescribed-routes fails the bad example and passes the good one", (t) =>
  examples(t, "no-undescribed-routes", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
  
  export const tasks = factory.createApp().get("/", async (c) => c.json([], 200));
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { taskListSchema } from "#/features/tasks/schema.ts";
  import { jsonResponse } from "#/lib/openapi.ts";
  
  export const tasks = factory
    .createApp()
    .get("/", describeRoute({ responses: { 200: jsonResponse("Tasks", taskListSchema) } }), async (c) => c.json([], 200));
  `,
    },
  }));
