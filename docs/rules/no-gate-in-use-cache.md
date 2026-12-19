# jigo/no-gate-in-use-cache

Waiting for navigation outside the cached read keeps request timing out of the cache.

## ❌ Bad

```ts apps/web/src/features/task/task.server.ts
export async function load() {
  "use cache: private";
  await navigation();
  return read();
}
```

## ✅ Good

```ts apps/web/src/features/task/task.server.ts
export async function load() {
  "use cache: private";
  return read();
}
```
