# jigo/no-stray-mounts

Every router mounts at /api/<name>, so URLs map straight to features.

## ❌ Bad

```ts apps/api/src/app.ts
import { factory } from "#/factory.ts";
import { tasks } from "#/features/tasks/routes.ts";

export const app = factory.createApp().route("/v1/tasks", tasks);
```

## ✅ Good

```ts apps/api/src/app.ts
import { factory } from "#/factory.ts";
import { tasks } from "#/features/tasks/routes.ts";

export const app = factory.createApp().route("/api/tasks", tasks);
```
