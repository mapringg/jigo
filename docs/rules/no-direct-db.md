# jigo/no-direct-db

Each feature's queries live in its db.ts, so data access has one place to test.

## ❌ Bad

```ts apps/api/src/features/tasks/service.ts
import postgres from "postgres";

export const sql = postgres();
```

## ✅ Good

```ts apps/api/src/features/tasks/db.ts
import postgres from "postgres";

export const sql = postgres();
```
