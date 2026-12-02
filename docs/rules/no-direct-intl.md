# jigo/no-direct-intl

One format module keeps dates and numbers in the same locale and time zone.

## ❌ Bad

```ts apps/web/src/features/notes/notes-date.ts
export const noteDate = (date: Date) => date.toLocaleDateString();
```

## ✅ Good

```ts apps/web/src/features/notes/notes-date.ts
import { formatDate } from "#/lib/format.ts";

export const noteDate = (date: Date) => formatDate(date);
```
