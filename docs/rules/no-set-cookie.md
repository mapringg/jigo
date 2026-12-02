# jigo/no-set-cookie

Forwarding session cookies in one place keeps auth handling auditable.

## ❌ Bad

```ts apps/web/src/features/task/task-actions.ts
export const sessionCookies = (response: Response) => response.headers.getSetCookie();
```

## ✅ Good

```ts apps/web/src/lib/api/session.ts
export const sessionCookies = (response: Response) =>
  response.headers.getSetCookie().filter((cookie) => cookie.startsWith("session="));
```

```ts apps/web/src/features/task/task-actions.ts
import { sessionCookies } from "#/lib/api/session.ts";

export const forward = (response: Response) => sessionCookies(response);
```
