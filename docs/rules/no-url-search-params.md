# jigo/no-url-search-params

Search params parsed by one schema stay typed and consistent across the app.

## ❌ Bad

```ts apps/web/src/features/task/task-filter.ts
export const filter = (search: string) => new URLSearchParams(search).get("q");
```

## ✅ Good

```ts apps/web/src/features/task/task-params.ts
export const filter = (search: string) => new URLSearchParams(search).get("q");
```
