import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("the OpenAPI spec mounts only in development", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-public-openapi"), [
    'apps/api/src/app.ts: Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".',
    'apps/api/src/app.ts: Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".',
    'apps/api/src/app.ts: Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".',
  ]);
});
