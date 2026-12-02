# jigo/no-direct-timers

One timer module lets tests control time and keeps cleanup in one place.

## ❌ Bad

```ts apps/web/src/features/notes/notes-save.ts
export const later = (run: () => void) => setTimeout(run, 500);
```

## ✅ Good

```ts apps/web/src/features/notes/notes-save.ts
import { after } from "#/lib/timer.ts";

export const later = (run: () => void) => after(500, run);
```
