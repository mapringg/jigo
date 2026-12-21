import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, OAUTH } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("routers mount at /api/<name> and OAuth routers at their spec paths", (t) => {
  deepEqual(found(lint(t, OAUTH), "no-stray-mounts"), [
    "apps/api/src/app.ts: Mount routers at /api/<plural-kebab>.",
    "apps/api/src/app.ts: Mount routers at /api/<plural-kebab>.",
  ]);
});

test("no-stray-mounts fails the bad example and passes the good one", (t) =>
  examples(t, "no-stray-mounts", {
    bad: {
      "apps/api/src/app.ts": `import { factory } from "#/factory.ts";
  import { tasks } from "#/features/tasks/routes.ts";
  
  export const app = factory.createApp().route("/v1/tasks", tasks);
  `,
    },
    good: {
      "apps/api/src/app.ts": `import { factory } from "#/factory.ts";
  import { tasks } from "#/features/tasks/routes.ts";
  
  export const app = factory.createApp().route("/api/tasks", tasks);
  `,
    },
  }));
