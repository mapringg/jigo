import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("routers are one chain of small inline handlers", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-loose-handlers"), [
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Move the logic into db.ts or service.ts so the handler fits in 10 lines.",
  ]);
});

test("no-loose-handlers fails the bad example and passes the good one", (t) =>
  examples(t, "no-loose-handlers", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  
  const tasks = factory.createApp();
  
  tasks.get("/", describeRoute({}), async (c) => c.json([], 200));
  
  export { tasks };
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { listTasks } from "#/features/tasks/db.ts";
  
  export const tasks = factory
    .createApp()
    .get("/", describeRoute({}), async (c) => c.json(await listTasks(c.var.auth.user.id), 200));
  `,
    },
  }));
