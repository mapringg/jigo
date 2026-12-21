import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("responses pass an explicit status outside streams", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-implicit-status"), [
    "apps/api/src/features/files/routes.ts: Pass the status explicitly: c.body(body, 200).",
    "apps/api/src/features/notes/routes.ts: Pass the status explicitly: c.json(body, 200).",
    "apps/api/src/features/users/routes.ts: Pass the status explicitly: c.json(body, 200).",
    "apps/api/src/middleware/guard.ts: Pass the status explicitly: c.json(body, 200).",
  ]);
});

test("no-implicit-status fails the bad example and passes the good one", (t) =>
  examples(t, "no-implicit-status", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  
  export const tasks = factory.createApp().get("/", describeRoute({}), async (c) => c.json([]));
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  
  export const tasks = factory.createApp().get("/", describeRoute({}), async (c) => c.json([], 200));
  `,
    },
  }));
