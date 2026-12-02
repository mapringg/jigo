import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("paths allow one sub-resource and nothing deeper", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-nested-paths"), [
    "apps/api/src/features/files/routes.ts: Write the route path as a string literal.",
    "apps/api/src/features/users/routes.ts: Use /, /:id, /<kebab-name> or GET and POST /:id/<kebab-name> as the path.",
  ]);
});
