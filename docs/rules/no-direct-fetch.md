# jigo/no-direct-fetch

One typed API client keeps every call checked against the server's routes.

## ❌ Bad

```ts apps/web/src/features/task/task-load.ts
export const load = () => fetch("/api/tasks");
```

## ✅ Good

```ts apps/web/src/lib/api/client.ts
export const load = () => fetch("/api/tasks");
```
