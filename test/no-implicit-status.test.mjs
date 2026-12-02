import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("responses pass an explicit status outside streams", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-implicit-status"), [
    "apps/api/src/features/files/routes.ts: Pass the status explicitly: c.body(body, 200).",
    "apps/api/src/features/notes/routes.ts: Pass the status explicitly: c.json(body, 200).",
    "apps/api/src/features/users/routes.ts: Pass the status explicitly: c.json(body, 200).",
    "apps/api/src/middleware/guard.ts: Pass the status explicitly: c.json(body, 200).",
  ]);
});
