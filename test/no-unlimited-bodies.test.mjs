import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("form uploads need bodyLimit", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unlimited-bodies"), [
    'apps/api/src/features/files/routes.ts: Add bodyLimit({ maxSize }) before v("form", schema) to cap the upload size.',
  ]);
});
