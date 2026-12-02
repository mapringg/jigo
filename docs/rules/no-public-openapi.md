# jigo/no-public-openapi

The API spec and docs stay private, served only in development.

## ❌ Bad

```ts apps/api/src/app.ts
import { openAPIRouteHandler } from "hono-openapi";

import { factory } from "#/factory.ts";

const base = factory.createApp();

export const app = base.get("/api/openapi.json", openAPIRouteHandler(base));
```

## ✅ Good

```ts apps/api/src/app.ts
import { openAPIRouteHandler } from "hono-openapi";

import { env } from "#/env.ts";
import { factory } from "#/factory.ts";

const base = factory.createApp();

export const app = env.NODE_ENV === "development" ? base.get("/api/openapi.json", openAPIRouteHandler(base)) : base;
```
