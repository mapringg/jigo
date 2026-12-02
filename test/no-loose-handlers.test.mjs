import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("routers are one chain of small inline handlers", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-loose-handlers"), [
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Move the logic into db.ts or service.ts so the handler fits in 10 lines.",
  ]);
});
