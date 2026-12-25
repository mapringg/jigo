import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, lintEachUntyped, examples } from "./lint.mjs";

test("handlers read only checked input", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unvalidated-input"), [
    "apps/api/src/features/users/routes.ts: Name a schema in factory.defineHandler({ param, query, json, form }) and read the input from the handler's second argument.",
  ]);
});

test("no-unvalidated-input fails the bad example and passes the good one", (t) =>
  examples(t, "no-unvalidated-input", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().post("/", factory.defineHandler({ response: taskSchema })(async (c) => createTask(await c.req.json())));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().post("/", factory.defineHandler({ json: taskSchema, response: taskSchema })(async (c, { json }) => createTask(json)));
`,
    },
  }));

const FILE = "apps/api/src/features/tasks/routes.ts";
const repo = (path, options) => ({
  [FILE]: `import { z } from "zod";
import { factory } from "#/factory.ts";
import { castTask, checkTask, idSchema, listedTask, looseTask, namedBy, schemas, taskSchema } from "#/features/tasks/schema.ts";
import { shared } from "#/lib/section.ts";
const localSchema = z.object({});
const run = async (c) => c.body(null, 204);
export const tasks = factory.createApp().post("${path}", factory.defineHandler(${options}async (c) => c.body(null, 204)));
`,
  "apps/api/src/features/tasks/schema.ts": `import { z } from "zod";
export const taskSchema = z.object({});
export function checkTask(value) { return value; }
export const looseTask = (value) => value;
export const castTask = ((value) => value) as unknown;
function inner(value) { return value; }
export { inner as listedTask };
export const namedBy = (name) => z.object({ name: z.literal(name) });
`,
});
const checkEach = (t, cases) => {
  const results = lintEachUntyped(
    t,
    cases.map(([path, options]) => repo(path, options)),
  );
  for (const [index, [path, options, expected]] of cases.entries())
    deepEqual(
      found(results[index], "no-unvalidated-input"),
      expected.map((message) => `${FILE}: ${message}`),
      `${path} ${options}`,
    );
};

test("a path parameter needs its schema", (t) => {
  const missing = ["Add param, a schema from schema.ts, for the parameters in this path."];
  checkEach(t, [
    ["/:id", "", missing],
    ["/:id/archive", "{ json: taskSchema })(", missing],
    ["/:id", "{ param: idSchema })(", []],
    ["/current", "", []],
  ]);
});

test("each checked part is a schema from schema.ts, never a function or the body option", (t) => {
  const loose = (name) =>
    `Pass a schema from schema.ts as ${name} instead of a function, which checks only what its author remembered.`;
  const named = (name) =>
    `Pass a schema as json instead of the function ${name}, which checks only what its author remembered.`;
  const move = (name) => `Write this ${name} schema in schema.ts and import it by name.`;
  const inline = "Write each option of factory.defineHandler here by name, so a reader sees every check.";
  const cases = [
    ["{ json: (value) => value })(", [loose("json")]],
    ["{ response: function (value) { return value; } })(", [loose("response")]],
    ["{ json: checkTask })(", [named("checkTask")]],
    ["{ json: looseTask })(", [named("looseTask")]],
    ["{ json: castTask })(", [named("castTask")]],
    ["{ json: listedTask })(", [named("listedTask")]],
    ["{ query: z.object({}) })(", [move("query")]],
    ["{ json: localSchema })(", [move("json")]],
    ["{ json: taskSchema.partial() })(", [move("json")]],
    ["{ body: taskSchema })(", ["Use json or form instead of body, which also accepts a form from another website."]],
    ["options)(", [inline]],
    ["{ ...options })(", [inline]],
    ['{ json: taskSchema, query: shared, param: schemas.id, header: namedBy("a") })(', []],
  ];
  checkEach(
    t,
    cases.map(([options, expected]) => ["/", options, expected]),
  );
});

test("middleware does not read checked input, which is not there yet", (t) => {
  const read =
    'export const lock = factory.defineMiddleware(async (c, next) => { c.req.valid("param"); await next(); });\n';
  const files = { "apps/api/src/middleware/lock.ts": read, "apps/api/src/features/tasks/service.ts": read };
  deepEqual(found(lint(t, files), "no-unvalidated-input"), [
    "apps/api/src/middleware/lock.ts: Pass the checked input in from the handler; middleware runs before defineHandler checks anything, so c.req.valid() is empty there.",
  ]);
});
