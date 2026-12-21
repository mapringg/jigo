import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("form uploads need bodyLimit", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unlimited-bodies"), [
    'apps/api/src/features/files/routes.ts: Add bodyLimit({ maxSize }) before v("form", schema) to cap the upload size.',
  ]);
});

test("no-unlimited-bodies fails the bad example and passes the good one", (t) =>
  examples(t, "no-unlimited-bodies", {
    bad: {
      "apps/api/src/features/files/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { uploadSchema } from "#/features/files/schema.ts";
  import { v } from "#/lib/validate.ts";
  
  export const files = factory
    .createApp()
    .post("/", describeRoute({}), v("form", uploadSchema), async (c) => c.body(null, 204));
  `,
    },
    good: {
      "apps/api/src/features/files/routes.ts": `import { describeRoute } from "hono-openapi";
  import { bodyLimit } from "hono/body-limit";
  
  import { factory } from "#/factory.ts";
  import { uploadSchema } from "#/features/files/schema.ts";
  import { v } from "#/lib/validate.ts";
  
  export const files = factory
    .createApp()
    .post("/", describeRoute({}), bodyLimit({ maxSize: 5_000_000 }), v("form", uploadSchema), async (c) =>
      c.body(null, 204),
    );
  `,
    },
  }));
