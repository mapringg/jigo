import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("routes use only get, post, patch and delete", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unknown-methods"), [
    "apps/api/src/features/files/routes.ts: Register each route with get, post, patch or delete.",
    "apps/api/src/features/files/routes.ts: Register each route with get, post, patch or delete.",
  ]);
});
