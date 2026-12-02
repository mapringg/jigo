# jigo/no-unlimited-bodies

A size limit on every upload stops one request from exhausting the server.

## ❌ Bad

```ts apps/api/src/features/files/routes.ts
import { describeRoute } from "hono-openapi";

import { factory } from "#/factory.ts";
import { uploadSchema } from "#/features/files/schema.ts";
import { v } from "#/lib/validate.ts";

export const files = factory
  .createApp()
  .post("/", describeRoute({}), v("form", uploadSchema), async (c) => c.body(null, 204));
```

## ✅ Good

```ts apps/api/src/features/files/routes.ts
import { describeRoute } from "hono-openapi";
import { bodyLimit } from "hono/body-limit";

import { factory } from "#/factory.ts";
import { uploadSchema } from "#/features/files/schema.ts";
import { v } from "#/lib/validate.ts";

export const files = factory
  .createApp()
  .post("/", describeRoute({}), bodyLimit({ maxSize: 5_000_000 }), v("form", uploadSchema), async (c) =>
    c.body(null, 204),
  );
```
