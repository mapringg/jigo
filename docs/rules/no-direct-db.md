# jigo/no-direct-db

Each feature's queries live in its db.ts, so data access has one place to test.

## ❌ Bad

```ts apps/api/src/features/tasks/service.ts
import postgres from "postgres";

const sql = postgres();

export const openTasks = () => sql`select * from tasks where done = false`;
```

## ✅ Good

```ts apps/api/src/features/tasks/db.ts
import postgres from "postgres";

const sql = postgres();

export const listOpenTasks = () => sql`select * from tasks where done = false`;
```

```ts apps/api/src/features/tasks/service.ts
import { listOpenTasks } from "#/features/tasks/db.ts";

export const openTasks = () => listOpenTasks();
```
