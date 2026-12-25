import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { found, ROUTES } from "./hono-fixtures.mjs";
import { lint, lintEachUntyped, examples } from "./lint.mjs";

const NAME_IT =
  "Name the schema of this answer in factory.defineHandler({ response }) and return the value; set another status with .respondWith((c, value) => c.json(value, 201)), and answer nothing with c.body(null, 204).";
const RENAME =
  "Name the schema of this answer in response and return the value, or, if this function builds the whole Response, start its name with answer, such as answerMcp(c).";
const BY_HAND =
  "Return the value and name its schema in response instead of writing JSON by hand; only text that is already JSON may go out with c.body().";
const AS_CHECKED = "Send the checked value as it is: .respondWith((c, value) => c.json(value, 201)).";

test("routes that answer with data name a response schema", (t) => {
  deepEqual(found(lint(t, ROUTES), "no-unchecked-answers"), [`apps/api/src/features/notes/routes.ts: ${NAME_IT}`]);
});

test("no-unchecked-answers fails the bad example and passes the good one", (t) =>
  examples(t, "no-unchecked-answers", {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().get("/", factory.defineHandler(async (c) => c.json(await listTasks(c.var.auth.user.id), 200)));
`,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
import { taskIdSchema, taskSchema, taskListSchema, uploadSchema } from "#/features/tasks/schema.ts";

export const tasks = factory.createApp().get("/", factory.defineHandler({ response: taskListSchema })(async (c) => listTasks(c.var.auth.user.id)));
`,
    },
  }));

test("a route sends only checked data, or a response that is not JSON", (t) => {
  const file = "apps/api/src/features/tasks/routes.ts";
  const repo = (handler) => ({
    [file]: `import { factory } from "#/factory.ts";
import { taskSchema } from "#/features/tasks/schema.ts";
import { parseJson, safeParseJson, toJson } from "#/lib/json.ts";
export const tasks = factory.createApp().get("/", factory.defineHandler${handler});
`,
  });
  const checked = "({ response: taskSchema })(async () => ({}))";
  const cases = [
    ["(async (c) => c.json({}, 200))", NAME_IT],
    ["(async () => ({}))", NAME_IT],
    ["(async () => listTasks())", NAME_IT],
    ["(async (c) => listTasks(c.var.auth.user.id))", NAME_IT],
    ['(async () => "<b>text</b>")', NAME_IT],
    ["(async (c) => { const rows = await listTasks(); return rows; })", NAME_IT],
    ["(async (c) => { if (c.var.auth) return c.body(null, 204); return listTasks(); })", NAME_IT],
    ["(async (c) => (c.var.auth ? c.redirect('/', 302) : { ok: true }))", NAME_IT],
    ["(async ({ json }) => json({}, 200))", NAME_IT],
    ["({ json: taskSchema })(async (c, { json }) => json)", NAME_IT],
    ["(async (c) => c.body(null, 204)).respondWith((c) => c.json({}, 200))", NAME_IT],
    ["(async (c) => c.get('session'))", NAME_IT],
    ["(async (c) => readTask(c))", RENAME],
    ["(async (c) => { const session = await getSession(c); return session; })", RENAME],
    ["(async (c) => signIn.finish(c.req.raw))", RENAME],
    ["(async (c) => c.body(JSON.stringify({}), 200))", BY_HAND],
    ["(async (c) => c.text(toJson({}), 200))", BY_HAND],
    ["(async (c) => { const text = toJson({}); return c.body(text, 200); })", BY_HAND],
    ["(async () => new Response(JSON.stringify({})))", BY_HAND],
    ["(async () => Response.json({}))", BY_HAND],
    [`${checked}.respondWith((c) => c.body(JSON.stringify({}), 200))`, BY_HAND],
    [`${checked}.respondWith((c, value) => c.json({ ...value, extra: 1 }, 200))`, AS_CHECKED],
    [`${checked}.respondWith((c) => c.json({}, 200))`, AS_CHECKED],
    [`${checked}.respondWith((c, { ok, ...rest }) => c.json(rest, 200))`, AS_CHECKED],
    [`${checked}.respondWith((c, value) => c.json({ body: value.body }, 200))`, AS_CHECKED],
    [`${checked}.respondWith((c, value) => c.json(value.body, value.status))`, null],
    [`${checked}.respondWith((c, { body, status }) => c.json(body, status))`, null],
    [`${checked}.respondWith((c, value) => { const { body, status } = value; return c.json(body, status); })`, null],
    [`${checked}.respondWith((c, value) => { const body = { ...value }; return c.json(body, 200); })`, AS_CHECKED],
    ["(async (c) => { const page = safeParseJson(1); return c.html(page.html, 200); })", null],
    ["(async (c) => c.notFound())", null],
    [checked, null],
    [`${checked}.respondWith((c, value) => c.json(value, 201))`, null],
    [`${checked}.respondWith((c, value) => (value.ok ? c.json(value, 200) : c.json(value, 409)))`, null],
    [`${checked}.respondWith((c, value) => (value instanceof Response ? value : c.json(value, 200)))`, null],
    ["(async (c) => c.body(null, 204))", null],
    ["(async (c) => c.body(await readCachedJson(), 200, { 'content-type': 'application/json' }))", null],
    ["(async (c) => { const text = parseJson(1); return c.body(text, 200); })", null],
    ["(async (c) => { await save([1].map((n) => { return n; })); return c.body(null, 204); })", null],
    ["(async (c) => { await save(); })", null],
    ["(async (c) => { throw new ApiError('not_found'); })", null],
    ["(async (c) => streamSSE(c, async (stream) => stream.writeSSE({ data: '' })))", null],
    ["(async (c) => answerMcp(c.req.raw, tools))", null],
    ["(async (c) => { const answer = await answerMcp(c.req.raw); return answer; })", null],
    ["(async () => result.toUIMessageStreamResponse())", null],
    ["(async () => proxy('https://example.com'))", null],
    ["(async () => new Response(null, { status: 405 }))", null],
    ["((c) => c.text('ok', 200))", null],
  ];
  const results = lintEachUntyped(
    t,
    cases.map(([handler]) => repo(handler)),
  );
  for (const [index, [handler, expected]] of cases.entries())
    deepEqual(
      found(results[index], "no-unchecked-answers"),
      expected === null ? [] : [`${file}: ${expected}`],
      handler,
    );
});
