# jigo/no-custom-params

One kebab-case vocabulary for search params keeps URLs and filters the same in every app.

| Kind         | Key                             | Value                                                  |
| ------------ | ------------------------------- | ------------------------------------------------------ |
| Search       | `q`                             | `z.string()`                                           |
| Sort         | `sort`                          | `z.enum(["-created-at", "title"])`; `-` is descending  |
| Pagination   | `cursor`                        | an opaque `z.string()`; no `page`, `offset` or `limit` |
| Date range   | `from`, `to`, `<field>-from/to` | `z.iso.date()` or `z.iso.datetime()`                   |
| Number range | `<field>-min`, `<field>-max`    | `z.coerce.number()`                                    |
| Preset       | `range`                         | `z.enum(["last-7-days"])`                              |
| Tab or view  | `tab`, `view`                   | `z.enum([...])` of kebab-case values                   |
| Filter       | kebab-case field name           | `z.enum([...])` of kebab-case values; repeat the key   |
| Flag         | positive name, e.g. `verified`  | `z.literal("true")`; leave it out for false            |

## ❌ Bad

```ts apps/web/src/features/task/task-params.ts
import { z } from "zod";

export const taskParams = z.object({
  keyword: z.string(),
  sortBy: z.enum(["createdAt"]),
  page: z.coerce.number(),
  startDate: z.string(),
});
```

## ✅ Good

```ts apps/web/src/features/task/task-params.ts
import { z } from "zod";

export const taskParams = z.object({
  q: z.optional(z.string()),
  sort: z._default(z.enum(["-created-at", "title"]), "-created-at"),
  cursor: z.optional(z.string()),
  "due-from": z.optional(z.iso.date()),
});
```
