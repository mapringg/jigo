# jigo/no-public-routes

One list of public routes makes every unauthenticated endpoint easy to audit.

## ❌ Bad

```ts apps/api/src/middleware/auth.ts
export const publicRoutes = ["/api/health"];
```

## ✅ Good

```ts apps/api/src/middleware/public-routes.ts
export const publicRoutes = ["/api/health"];
```
