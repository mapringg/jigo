# jigo/no-set-cookie

Forwarding session cookies in one place keeps auth handling auditable.

## ❌ Bad

```ts apps/web/src/features/task/task-cookie.ts
export const cookies = (headers: Headers) => headers.getSetCookie();
```

## ✅ Good

```ts apps/web/src/lib/api/session.ts
export const cookies = (headers: Headers) => headers.getSetCookie();
```
