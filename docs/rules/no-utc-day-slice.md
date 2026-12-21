# jigo/no-utc-day-slice

A day sliced from an ISO string is the UTC day, which is wrong near midnight in the app's time zone.

## ❌ Bad

```ts apps/api/src/features/sales/sales-day.ts
export const purchasedOn = (time: Date) => time.toISOString().slice(0, 10);
```

## ✅ Good

```ts apps/api/src/features/sales/sales-day.ts
import { localDay } from "#/lib/format.ts";

export const purchasedOn = (time: Date) => localDay(time);
```

`src/lib/format.ts` owns the conversion; in Bangkok, a UTC slice gives yesterday's date between 00:00 and 07:00.
