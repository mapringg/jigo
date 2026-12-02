import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("handlers read input only through v()", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unvalidated-input"), [
    "apps/api/src/features/users/routes.ts: Validate with v() from #/lib/validate and read the input with c.req.valid().",
  ]);
});
