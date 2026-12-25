import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, lintEachUntyped, examples } from "./lint.mjs";

test("routers are one chain of small inline handlers", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-loose-handlers"), [
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Move the logic into db.ts or service.ts so the handler fits in 10 lines.",
    "apps/api/src/features/users/routes.ts: Write this route as factory.defineHandler({ param, query, json, response })(async (c, input) => ...), naming only the parts it has, or as factory.defineHandler(async (c) => ...) when it has none.",
  ]);
});

test("no-loose-handlers fails the bad example and passes the good one", (t) =>
  examples(t, "no-loose-handlers", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";

export const tasks = factory.createApp().get("/", async (c) => c.body(null, 204));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().get("/", factory.defineHandler({ response: taskListSchema })(async (c) => listTasks(c.var.auth.user.id)));
`,
    },
  }));

test("every route calls factory.defineHandler itself, without a wrapper", (t) => {
  const shape =
    "Write this route as factory.defineHandler({ param, query, json, response })(async (c, input) => ...), naming only the parts it has, or as factory.defineHandler(async (c) => ...) when it has none.";
  const inline = "Write the handler inline as the last argument.";
  const alias = "Call factory.defineHandler as the last argument of the route itself, without a wrapper or an alias.";
  const tasks = "apps/api/src/features/tasks/routes.ts";
  const app = "apps/api/src/app.ts";
  const route = (last) => `export const tasks = factory.createApp().get("/", ${last});`;
  const cases = [
    [tasks, route("async (c) => c.body(null, 204)"), [shape]],
    [tasks, route("answer"), [shape]],
    [tasks, route("...factory.createHandlers(answer)"), [shape]],
    [tasks, route("traced(factory.defineHandler(async (c) => c.body(null, 204)))"), [alias, shape]],
    [tasks, route("factory.defineHandler(answer)"), [inline]],
    [tasks, route("factory.defineHandler({})(answer)"), [inline]],
    [tasks, route("factory.defineHandler({})(async () => 1).respondWith(answer)"), [inline]],
    [
      tasks,
      `const { defineHandler } = factory;\n${route("defineHandler(async (c) => c.body(null, 204))")}`,
      [alias, shape],
    ],
    ["apps/api/src/lib/route.ts", "export const route = (schema) => factory.defineHandler({ json: schema });", [alias]],
    ["apps/api/src/lib/route.ts", 'export const route = factory["defineHandler"];', [alias]],
    [app, 'export const app = factory.createApp().get("/health", (c) => c.text("ok", 200));', [shape]],
    [
      app,
      'export const app = factory.createApp().get("/health", factory.defineHandler((c) => c.text("ok", 200)));',
      [],
    ],
    [app, 'const shell = () => factory.createApp();\nshell().get("/health", (c) => c.text("ok", 200));', [shape]],
    [
      app,
      'function shell() {\n  return factory.createApp().use(log);\n}\nconst api = shell();\nexport const all = api.get("/health", (c) => c.text("ok", 200));',
      [shape],
    ],
    [tasks, 'export const add = (api: Hono<Env>) => api.get("/", (c) => c.body(null, 204));', [shape]],
    [
      tasks,
      'function shell() { const api = factory.createApp(); return api; }\nexport const all = shell().get("/", (c) => c.body(null, 204));',
      [shape],
    ],
    [tasks, 'export const all = guard(factory.createApp()).get("/", (c) => c.body(null, 204));', [shape]],
    [tasks, 'const broker = express();\nbroker.get("/callback", (req, res) => res.end());', []],
    [tasks, 'export const load = (cache: Cache) => cache.get("/", fallback);', []],
    [tasks, route("cors(), factory.defineHandler(guard, async (c) => c.body(null, 204))"), []],
    [tasks, route("factory.defineHandler({})(guard, async () => 1).respondWith((c) => c.body(null, 204))"), []],
  ];
  const results = lintEachUntyped(
    t,
    cases.map(([path, body]) => ({ [path]: `import { factory } from "#/factory.ts";\n${body}\n` })),
  );
  for (const [index, [path, body, expected]] of cases.entries())
    deepEqual(
      found(results[index], "no-loose-handlers"),
      expected.map((message) => `${path}: ${message}`),
      body,
    );
});

test("a tool's function stays small, and the function that registers tools may be long", (t) => {
  const lines = (count) => "await step();\n".repeat(count);
  const long = `async () => {\n${lines(9)}}`;
  const short = `async () => {\n${lines(8)}}`;
  const message =
    "apps/api/src/features/tasks/tools.ts: Move the logic into service.ts, or a schema into schema.ts, so this function fits in 10 lines.";
  const tooLong = [
    `export const tools = [defineTool({ name: "a", run: ${long} })];`,
    `export const add = (server) => {\nserver.registerTool("a", {}, ${long});\n};`,
    `const run = ${long};\nexport const tools = [defineTool({ name: "a", run })];`,
    `async function run() {\n${lines(9)}}\nexport const tools = [defineTool({ name: "a", run })];`,
    `export const tools = [defineTool({ name: "a", run: withAuth(${long}) })];`,
    `export const tools = [defineTool({ name: "a", run: (${long}) as Run })];`,
    `export const add = (server) => server.registerTool("a", {}, traced(${long}));`,
    `export const tools = [defineTool({ name: "a", run: async () => {\n${lines(8)}return save({ name, description: "A", input });\n} })];`,
    `export const tools = [defineTool({ name: "a", run: async () => {\n${lines(8)}return createPowerTool(input);\n} })];`,
  ];
  const many = 'server.registerTool("a", {}, run);\n'.repeat(12);
  const allowed = [
    `export const tools = defineTools((server) => {\n${many}});`,
    `export const tools = defineTools(names.map((name) => ({\nname,\ndescription: "A",\ninput,\n${"\n".repeat(9)}run })));`,
    `export const tools = { register(server) {\n${many}} };`,
    `export const tools = { register: (server) => {\n${many}} };`,
    `export const make = (name) => ({\nname,\ndescription: "A",\ninput,\n${"\n".repeat(9)}run });`,
    `export const tools = [defineTool({ name: "a", run: ${short} })];`,
    `export const add = (server) => {\nserver.registerTool("a", {}, ${short});\n};`,
  ];
  const bodies = [...tooLong, ...allowed];
  const results = lintEachUntyped(
    t,
    bodies.map((body) => ({ "apps/api/src/features/tasks/tools.ts": body })),
  );
  for (const [index, body] of bodies.entries())
    deepEqual(found(results[index], "no-loose-handlers"), index < tooLong.length ? [message] : [], body);
});

test("only an API's tools.ts may register a whole area's tools in one function", (t) => {
  const body = `export const add = (server) => {\n${'server.registerTool("a", {}, run);\n'.repeat(60)}};\n`;
  const results = lintEachUntyped(
    t,
    [
      "apps/api/src/features/tasks/tools.ts",
      "apps/api/src/features/tools/tools.ts",
      "apps/api/src/features/tasks/service.ts",
      "apps/web/src/features/tools/tools.ts",
      "packages/shared/src/features/tasks/tools.ts",
    ].map((path) => ({ [path]: body })),
  );
  deepEqual(
    results.map((result) => result.filter(({ rule }) => /max-(?:lines-per-function|statements)/.test(rule)).length),
    [0, 0, 2, 2, 2],
  );
});
