import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, OAUTH } from "./hono-fixtures.mjs";
import { lint } from "./lint.mjs";

test("routers mount at /api/<name> and OAuth routers at their spec paths", (t) => {
  deepEqual(found(lint(t, OAUTH), "no-stray-mounts"), [
    "apps/api/src/app.ts: Mount routers at /api/<plural-kebab>.",
    "apps/api/src/app.ts: Mount routers at /api/<plural-kebab>.",
  ]);
});
