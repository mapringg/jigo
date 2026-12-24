import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only, examples } from "./lint.mjs";

const routes = (body) =>
  `import { factory } from "#/factory.ts";\nimport { findTask, listTasks, saveTask } from "#/features/tasks/db.ts";\n${body}`;

const summaries = (result) =>
  only(result, "no-thin-services")
    .map((item) => `${item.file}: ${item.message.split(" ").slice(0, 3).join(" ")}`)
    .sort();

test("services exist only for work that needs more than one db call", (t) => {
  const result = lint(t, {
    "apps/api/src/features/tasks/service.ts": `import { findTask, saveTask } from "#/features/tasks/db.ts";
export const get = async (id: string) => findTask(id);
export async function load(id: string) {
  return await findTask(id);
}
export async function rename(id: string, name: string) {
  const task = await findTask(id);
  return saveTask({ ...task, name });
}
`,
    "apps/api/src/features/tasks/routes.ts": routes(`export const tasks = factory
  .createApp()
  .get("/", async (c) => c.json(await listTasks(), 200))
  .post("/:id/copy", async (c) => {
    const task = await findTask(c.req.valid("param").id);
    return c.json(await saveTask(task), 201);
  });
`),
    "apps/api/src/features/notes/routes.ts":
      'import { verify } from "#/upstreams/line.ts";\nimport { factory } from "#/factory.ts";\nexport const notes = factory.createApp().get("/", async (c) => c.json(await verify(), 200));\n',
  });
  deepEqual(summaries(result), [
    "apps/api/src/features/notes/routes.ts: Call outside services",
    "apps/api/src/features/tasks/routes.ts: Move steps that",
    "apps/api/src/features/tasks/service.ts: Call findTask from",
    "apps/api/src/features/tasks/service.ts: Call findTask from",
  ]);
});

test("no-thin-services fails the bad example and passes the good one", (t) =>
  examples(t, "no-thin-services", {
    bad: {
      "apps/api/src/features/tasks/service.ts": `import { listTasks } from "#/features/tasks/db.ts";
  
  export const getTasks = async (userId: string) => listTasks(userId);
  `,
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { archiveTask, findTask } from "#/features/tasks/db.ts";
  
  export const tasks = factory.createApp().post("/:id/archive", describeRoute({}), async (c) => {
    const task = await findTask(c.req.param("id"));
    return c.json(await archiveTask(task), 200);
  });
  `,
    },
    good: {
      "apps/api/src/features/tasks/service.ts": `import { archiveTask, findTask } from "#/features/tasks/db.ts";
  import { ApiError } from "#/lib/errors.ts";
  
  export async function archive(id: string) {
    const task = await findTask(id);
    if (task === null) throw new ApiError("not_found");
    return archiveTask(task);
  }
  `,
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { listTasks } from "#/features/tasks/db.ts";
  import { archive } from "#/features/tasks/service.ts";
  
  export const tasks = factory
    .createApp()
    .get("/", describeRoute({}), async (c) => c.json(await listTasks(c.var.auth.user.id), 200))
    .post("/:id/archive", describeRoute({}), async (c) => c.json(await archive(c.req.valid("param").id), 200));
  `,
    },
  }));

test("a tool calls one service or db function, never an outside service", (t) => {
  const result = lint(t, {
    "apps/api/src/features/tasks/tools.ts": `import { findTask, saveTask } from "#/features/tasks/db.ts";
export const tools = [
  defineTool({ name: "find", run: async (id) => findTask(id) }),
  defineTool({ name: "copy", run: async (id) => saveTask(await findTask(id)) }),
];
`,
    "apps/api/src/features/named/tools.ts": `import { findTask, listTasks } from "#/features/named/db.ts";
async function runFind(id: string) { return findTask(id); }
async function runList() { return listTasks(); }
export const tools = [defineTool({ name: "find", run: runFind }), defineTool({ name: "list", run: runList })];
`,
    "apps/api/src/features/twice/tools.ts": `import { findTask, saveTask } from "#/features/twice/db.ts";
async function copy(id: string) { return saveTask(await findTask(id)); }
export const tools = [defineTool({ name: "copy", run: copy })];
`,
    "apps/api/src/features/notes/tools.ts":
      'import { verify } from "#/upstreams/line.ts";\nexport const tools = [defineTool({ name: "verify", run: verify })];\n',
  });
  deepEqual(summaries(result), [
    "apps/api/src/features/notes/tools.ts: Call outside services",
    "apps/api/src/features/tasks/tools.ts: Move steps that",
    "apps/api/src/features/twice/tools.ts: Move steps that",
  ]);
});

test("a function declared inside a handler still counts with the handler", (t) => {
  const result = lint(t, {
    "apps/api/src/features/tasks/routes.ts": routes(`export const tasks = factory.createApp().get("/", async (c) => {
  async function find() { return findTask("a"); }
  return c.json(await saveTask(await find()), 200);
});
`),
  });
  deepEqual(summaries(result), ["apps/api/src/features/tasks/routes.ts: Move steps that"]);
});
