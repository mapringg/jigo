import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("the OpenAPI spec mounts only in development", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-public-openapi"), [
    'apps/api/src/app.ts: Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".',
    'apps/api/src/app.ts: Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".',
    'apps/api/src/app.ts: Mount the OpenAPI spec and docs only inside env.NODE_ENV === "development".',
  ]);
});

test("no-public-openapi fails the bad example and passes the good one", (t) =>
  examples(t, "no-public-openapi", {
    bad: {
      "apps/api/src/app.ts": `import { openAPIRouteHandler } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  
  const base = factory.createApp();
  
  export const app = base.get("/api/openapi.json", openAPIRouteHandler(base));
  `,
    },
    good: {
      "apps/api/src/app.ts": `import { openAPIRouteHandler } from "hono-openapi";
  
  import { env } from "#/env.ts";
  import { factory } from "#/factory.ts";
  
  const base = factory.createApp();
  
  export const app = env.NODE_ENV === "development" ? base.get("/api/openapi.json", openAPIRouteHandler(base)) : base;
  `,
    },
  }));
