import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint, only, examples } from "./lint.mjs";

const params = (body) =>
  `import { z } from "zod";\nconst sorts = ["-created-at", "title"] as const;\nexport const params = z.object({ ${body} });\n`;

test("params checks standard names and LIFF validateSearch", (t) => {
  const result = lint(t, {
    "apps/liff/src/features/task/task-params.ts": params('q: z.string(), cursor: z.string(), "due-from": z.iso.date()'),
    "apps/liff/src/features/user/user-params.ts": params("page: z.number(), s: z.string()"),
    "apps/web/src/features/task/task-params.ts": params(
      'q: z.catch(z.optional(z.string().check(z.trim())), undefined), sort: z.catch(z._default(z.enum(sorts), "-created-at"), "-created-at"), range: z.enum(["last-7-days"]), from: z.optional(z.iso.date()), to: z.iso.datetime(), cursor: z.array(z.string()), status: z.enum(["in-progress", "done"]), "price-min": z.coerce.number(), verified: z.optional(z.literal("true"))',
    ),
    "apps/web/src/features/order/order-params.ts": params(
      "due_date: z.string(), sortBy: z.string(), keyword: z.string()",
    ),
    "apps/liff/src/app/tasks.tsx":
      'import { createFileRoute } from "@tanstack/react-router";\nimport { params } from "#/features/task/task-params.ts";\nexport const Route = createFileRoute("/tasks")({ validateSearch: params });\n',
    "apps/liff/src/app/users.tsx":
      'import { createFileRoute } from "@tanstack/react-router";\nimport { z } from "zod";\nexport const Route = createFileRoute("/users")({ validateSearch: z.object({}) });\n',
  });
  deepEqual(filesWith(result, "no-custom-params"), [
    "apps/liff/src/app/users.tsx",
    "apps/liff/src/features/user/user-params.ts",
    "apps/web/src/features/order/order-params.ts",
  ]);
});

test("params wants kebab-case keys and values and the standard value schemas", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-params.ts": params(
      'dueFrom: z.iso.date(), "page-size": z.number(), [key]: z.string(), sort: z.enum(["-createdAt"]), tab: z.string(), status: z.enum(["IN_PROGRESS"]), from: z.string(), cursor: z.coerce.number()',
    ),
  });
  deepEqual(
    only(result, "no-custom-params").map((item) => item.message),
    [
      "Rename dueFrom to kebab-case, such as due-from.",
      "Rename page-size to a standard param name: q, sort, cursor, from, to, range, tab, view, <field>-from, <field>-to, <field>-min, <field>-max or a kebab-case field name.",
      "Use a literal kebab-case key instead of a computed one.",
      'Write sort values in kebab-case with a leading - for descending, such as "-created-at".',
      "Make tab a z.enum of kebab-case values.",
      'Use kebab-case values in status\'s z.enum, such as "last-7-days".',
      "Parse from with z.iso.date() or z.iso.datetime().",
      "Parse cursor as an opaque z.string().",
    ],
  );
});

test("no-custom-params fails the bad example and passes the good one", (t) =>
  examples(t, "no-custom-params", {
    bad: {
      "apps/web/src/features/task/task-params.ts": `import { z } from "zod";
  
  export const taskParams = z.object({
    keyword: z.string(),
    sortBy: z.enum(["createdAt"]),
    page: z.coerce.number(),
    startDate: z.string(),
  });
  `,
    },
    good: {
      "apps/web/src/features/task/task-params.ts": `import { z } from "zod";
  
  export const taskParams = z.object({
    q: z.optional(z.string()),
    sort: z._default(z.enum(["-created-at", "title"]), "-created-at"),
    cursor: z.optional(z.string()),
    "due-from": z.optional(z.iso.date()),
  });
  `,
    },
  }));
