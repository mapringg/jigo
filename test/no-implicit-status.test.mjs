import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, lintEachUntyped, examples } from "./lint.mjs";

test("responses pass an explicit status outside streams", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-implicit-status"), [
    "apps/api/src/features/files/routes.ts: Pass the status explicitly: c.body(body, 200).",
    "apps/api/src/features/notes/routes.ts: Pass the status explicitly: c.json(body, 200).",
    "apps/api/src/features/users/routes.ts: Pass the status explicitly: c.json(body, 200).",
    "apps/api/src/middleware/guard.ts: Pass the status explicitly: c.json(body, 200).",
  ]);
});

test("no-implicit-status fails the bad example and passes the good one", (t) =>
  examples(t, "no-implicit-status", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";

export const tasks = factory.createApp().delete("/", factory.defineHandler(async (c) => c.body(null)));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";

export const tasks = factory.createApp().delete("/", factory.defineHandler(async (c) => c.body(null, 204)));
`,
    },
  }));

test("a checked answer sets its status where the typed client can see it", (t) => {
  const repo = (route) => ({
    "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";\nimport { taskSchema } from "#/features/tasks/schema.ts";\nexport const tasks = factory.createApp().post("/", ${route});\n`,
  });
  const file = "apps/api/src/features/tasks/routes.ts";
  const hidden = `${file}: Set the status in the answer: .respondWith((c, value) => c.json(value, 201)).`;
  const start = "factory.defineHandler({ response: taskSchema })";
  const cases = [
    [`${start}(async (c) => { c.status(201); return {}; })`, [hidden]],
    [`factory.defineHandler(async (ctx) => { ctx.status(201); return ctx.body(null, 201); })`, [hidden]],
    [
      `${start}(async () => ({})).respondWith((c, value) => c.json(value))`,
      [`${file}: Pass the status explicitly: c.json(body, 200).`],
    ],
    [`${start}(async () => ({})).respondWith((c, value) => c.json(value, 201))`, []],
    [`${start}(async () => ({}))`, []],
  ];
  const results = lintEachUntyped(
    t,
    cases.map(([route]) => repo(route)),
  );
  for (const [index, [route, expected]] of cases.entries())
    deepEqual(found(results[index], "no-implicit-status"), expected, route);
});
