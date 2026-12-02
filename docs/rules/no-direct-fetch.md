# jigo/no-direct-fetch

One typed API client keeps every call checked against the server's routes.

## ❌ Bad

```ts apps/web/src/features/task/task-load.ts
export const loadTasks = async () => (await fetch("/api/tasks")).json();
```

## ✅ Good

```ts apps/web/src/lib/api/client.browser.ts
import { createClient } from "api/client";

export const browserClient = createClient("/");

export { parseResponse as read } from "hono/client";
```

```ts apps/web/src/features/task/task-load.ts
import { browserClient, read } from "#/lib/api/client.browser.ts";

export const loadTasks = () => read(browserClient.api.tasks.$get());
```
