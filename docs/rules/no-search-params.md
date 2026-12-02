# jigo/no-search-params

Search params parsed by one schema stay typed and consistent across the app.

## ❌ Bad

```ts apps/web/src/features/task/task-view.ts
export const read = (url: URL) => url.searchParams;
```

## ✅ Good

```ts apps/web/src/features/task/task-params.ts
export const read = (url: URL) => url.searchParams;
```
