# jigo/no-features-in-shared

Shared code that imports a feature drags that feature into every page that uses it.

## ❌ Bad

```ts apps/web/src/lib/links.ts
import { taskHref } from "#/features/task/task-params.ts";

export const links = [taskHref];
```

## ✅ Good

```ts apps/web/src/lib/links.ts
export const links = ["/"];
```
