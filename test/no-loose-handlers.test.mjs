import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, examples } from "./lint.mjs";

test("routers are one chain of small inline handlers", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-loose-handlers"), [
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Build each router as one chain: factory.createApp().get(...).post(...).",
    "apps/api/src/features/users/routes.ts: Move the logic into db.ts or service.ts so the handler fits in 10 lines.",
  ]);
});

test("no-loose-handlers fails the bad example and passes the good one", (t) =>
  examples(t, "no-loose-handlers", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  
  const tasks = factory.createApp();
  
  tasks.get("/", describeRoute({}), async (c) => c.json([], 200));
  
  export { tasks };
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { describeRoute } from "hono-openapi";
  
  import { factory } from "#/factory.ts";
  import { listTasks } from "#/features/tasks/db.ts";
  
  export const tasks = factory
    .createApp()
    .get("/", describeRoute({}), async (c) => c.json(await listTasks(c.var.auth.user.id), 200));
  `,
    },
  }));

test("a tool's function stays small, and the function that registers tools may be long", (t) => {
  const lines = (count) => "await step();\n".repeat(count);
  const long = `async () => {\n${lines(9)}}`;
  const short = `async () => {\n${lines(8)}}`;
  const tools = (body) => ({ "apps/api/src/features/tasks/tools.ts": body });
  const hits = (body) => found(lint(t, tools(body)), "no-loose-handlers");
  const message =
    "apps/api/src/features/tasks/tools.ts: Move the logic into service.ts so the tool's function fits in 10 lines.";
  deepEqual(hits(`export const tools = [defineTool({ name: "a", run: ${long} })];`), [message]);
  deepEqual(hits(`export const add = (server) => {\nserver.registerTool("a", {}, ${long});\n};`), [message]);
  deepEqual(hits(`export const tools = [defineTool({ name: "a", run: ${short} })];`), []);
  deepEqual(hits(`export const add = (server) => {\nserver.registerTool("a", {}, ${short});\n};`), []);
});
