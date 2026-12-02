# jigo/no-document-cookie

Cookie parsing and attributes are easy to get wrong, so one helper owns them.

## ❌ Bad

```ts apps/web/src/features/task/task-theme.ts
export const theme = () => document.cookie.split("; ").find((item) => item.startsWith("theme="));
```

## ✅ Good

```ts apps/web/src/lib/cookie.browser.ts
export const readCookie = (name: string) =>
  document.cookie
    .split("; ")
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1);
```

```ts apps/web/src/features/task/task-theme.ts
import { readCookie } from "#/lib/cookie.browser.ts";

export const theme = () => readCookie("theme");
```
