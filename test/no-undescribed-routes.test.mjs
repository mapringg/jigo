import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("every route has describeRoute", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-undescribed-routes"), [
    "apps/api/src/features/notes/routes.ts: Add describeRoute with the response schemas from schema.ts to this route.",
    "apps/api/src/features/users/routes.ts: Add describeRoute with the response schemas from schema.ts to this route.",
  ]);
});
