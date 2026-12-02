# jigo/no-upstream-fetch

Calls to outside services go through one module with a timeout per vendor.

## ❌ Bad

```ts apps/api/src/features/tasks/service.ts
export const loadTasks = async () => fetch("https://vendor.example/tasks");
```

## ✅ Good

```ts apps/api/src/upstreams/vendor.ts
export const loadTasks = async () => fetch("https://vendor.example/tasks", { signal: AbortSignal.timeout(5000) });
```
