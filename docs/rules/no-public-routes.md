# jigo/no-public-routes

One list of public routes makes every unauthenticated endpoint easy to audit.

## ❌ Bad

```ts apps/api/src/middleware/auth.ts
export const publicRoutes = ["/api/health", "/api/sessions"];

export const isPublic = (path: string) => publicRoutes.includes(path);
```

## ✅ Good

```ts apps/api/src/middleware/public-routes.ts
export const publicRoutes = ["/api/health", "/api/sessions"];
```

```ts apps/api/src/middleware/auth.ts
import { publicRoutes } from "#/middleware/public-routes.ts";

export const isPublic = (path: string) => publicRoutes.includes(path);
```
