import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { crashes, examples, lintEachUntyped, only } from "./lint.mjs";

const RULE = "no-unchecked-records";
const FILE = "apps/api/src/features/tasks/db.ts";
const KINDS = { Infer: "type", Check: "read", Write: "hollow", Make: "helper" };

const HELPER = `import type { Document } from "mongodb";
import { z } from "zod";
import { appDatabase } from "#/infra/app-database.ts";
export function defineCollection<S extends z.ZodType<Document>>(name: string, schema: S) {
  return () => {
    const stored = appDatabase().collection<z.infer<S>>(name);
    return {
      findOne: async (filter: object) => {
        const record = await stored.findOne(filter);
        return record === null ? null : schema.parse(record);
      },
      list: async (filter: object) => remember(await stored.find(filter).toArray()),
    };
  };
}
const remember = (records: Document[]) => records;
`;
const HEAD = `import { ObjectId } from "mongodb";
import type { Collection, Db, Document, WithId } from "mongodb";
import { z } from "zod";
import { appDatabase } from "#/infra/app-database.ts";
import { defineCollection } from "#/infra/collection.ts";
import { rawTasks, stores } from "#/infra/raw.ts";
import type { HandTask, SharedTask } from "#/infra/raw.ts";
const taskSchema = z.object({ _id: z.string(), title: z.string(), tags: z.array(z.string()) });
type Task = z.infer<typeof taskSchema>;
const tasks = () => appDatabase().collection<Task>("tasks");
const ID_ONLY = { projection: { _id: 1 } } as const;
`;
const RAW = `import { z } from "zod";
import { appDatabase } from "#/infra/app-database.ts";
const sharedSchema = z.object({ title: z.string() });
export type SharedTask = z.infer<typeof sharedSchema>;
export type HandTask = { title: string };
export const rawTasks = () => appDatabase().collection("tasks");
export const stores = { tasks: rawTasks };
`;

const repo = (code) => ({
  "apps/api/src/infra/collection.ts": HELPER,
  "apps/api/src/infra/raw.ts": RAW,
  [FILE]: `${HEAD}${code}\n`,
});

function kinds(result) {
  deepEqual(crashes(result), []);
  return only(result, RULE).map(({ message }) => KINDS[message.split(" ")[0]]);
}

function checkAll(t, cases) {
  const results = lintEachUntyped(
    t,
    cases.map(([code]) => repo(code)),
  );
  for (const [index, [code, ...expected]] of cases.entries()) deepEqual(kinds(results[index]), expected, code);
}

test("no-unchecked-records fails the bad example and passes the good one", (t) =>
  examples(t, RULE, {
    bad: {
      [FILE]: `import { appDatabase } from "#/infra/app-database.ts";
type Task = { _id: string; title: string };
export const readTask = async (id: string) => appDatabase().collection<Task>("tasks").findOne({ _id: id });
`,
    },
    good: {
      "apps/api/src/infra/collection.ts": HELPER,
      [FILE]: `import { defineCollection } from "#/infra/collection.ts";
import { taskSchema } from "#/features/tasks/schema.ts";
const tasks = defineCollection("tasks", taskSchema);
export const readTask = async (id: string) => tasks().findOne({ _id: id });
`,
    },
  }));

test("the type of a stored record comes from a schema", (t) =>
  checkAll(t, [
    ["interface Doc { title: string }\nconst a = () => appDatabase().collection<Doc>('a');", "type"],
    ["const a = () => appDatabase().collection<{ _id: string; title?: string }>('a');", "type"],
    ["const a = () => appDatabase().collection<HandTask>('a');", "type"],
    ["const a = () => appDatabase().collection<Task & { extra: string }>('a');", "type"],
    ["interface More extends Task { extra: string }\nconst a = () => appDatabase().collection<More>('a');", "type"],
    ["const a = () => appDatabase().collection<Omit<HandTask, 'title'>>('a');", "type"],
    ["const a = <T extends Document>(name: string) => appDatabase().collection<T>(name);", "type"],
    ["const a = defineCollection<HandTask>('a', taskSchema);", "type"],
    ["const a = async (rows: Collection<HandTask>) => rows.countDocuments();", "type"],
    ["const a: Collection<HandTask> = appDatabase().collection('a');", "type"],
    ["const a = appDatabase().collection('a') as Collection<HandTask>;", "type"],
    ["const a = async () => taskSchema.parse(await tasks().aggregate<HandTask>([]).next());", "type"],
    ["const a = async () => taskSchema.parse(await tasks().find().project<{ title: string }>({}).next());", "type"],
    ["const a = async () => taskSchema.parse(await tasks().findOne<HandTask>({}));", "type"],
    [
      "const made = z.custom<HandTask>();\nconst a = () => appDatabase().collection<z.infer<typeof made>>('a');",
      "type",
    ],
    ["const a = () => appDatabase().collection<SharedTask>('a');"],
    ["const a = () => appDatabase().collection<Pick<Task, '_id'> | WithId<SharedTask>>('a');"],
    ["type Page<T> = { _id: ObjectId } & T;\nconst a = () => appDatabase().collection<Page<Task>>('a');"],
    ["const a = () => appDatabase().collection<{ _id: string; data: unknown }>('a');"],
    ["const a = () => appDatabase().collection<Record<string, unknown>>('a');"],
    ["const a = async <T extends Document>(rows: Collection<T>) => rows.countDocuments();"],
    [
      "const a = async <T extends Document>(schema: z.ZodType<T>) => schema.parse(await tasks().aggregate<T>([]).next());",
    ],
    ["type Collection2<T> = T[];\nconst a = (rows: Collection2<HandTask>) => rows.find((row) => row.title);"],
  ]));

test("a schema that accepts every record does not count", (t) =>
  checkAll(t, [
    ["const a = defineCollection('a', z.custom<HandTask>());", "hollow"],
    ["const a = defineCollection('a', z.any());", "hollow"],
    ["const a = defineCollection('a', z.object({ task: z.custom<HandTask>() }));", "hollow"],
    ["const a = defineCollection('a', taskSchema as z.ZodType<HandTask>);", "hollow"],
    ["const looseSchema = z.array(z.custom<HandTask>());\nconst a = defineCollection('a', looseSchema);", "hollow"],
    ["export const a = async () => z.custom<HandTask>().parse(await tasks().findOne({}));", "read"],
    [
      "const trust = <T>(value: unknown) => z.custom<T>().parse(value);\nexport const a = async () => trust<HandTask>(await tasks().findOne({}));",
      "read",
    ],
    ["const a = defineCollection('a', z.object({ id: z.custom<ObjectId>((id) => id instanceof ObjectId) }));"],
    ["const a = defineCollection('a', taskSchema);"],
  ]));

test("a record is checked before anything but its _id is used", (t) =>
  checkAll(t, [
    ["export const a = async () => tasks().findOne({});", "read"],
    ["export async function a() { const task = await tasks().findOne({}); return task?.title; }", "read"],
    ["export async function a() { const { title } = (await tasks().findOne({}))!; return title; }", "read"],
    ["export async function a() { return (await tasks().findOne({})) as HandTask; }", "read"],
    [
      "export async function a() { const all = await tasks().find().toArray(); return all.map((x) => x.title); }",
      "read",
    ],
    ["export async function a() { for await (const task of tasks().find()) send(task.title); }", "read"],
    ["export async function a() { let task; task = await tasks().findOne({}); send(task); }", "read"],
    ["export const a = async () => rawTasks().findOneAndUpdate({}, {}, { returnDocument: 'after' });", "read"],
    ["export const a = async () => stores.tasks().findOneAndDelete({});", "read"],
    ["export const a = async () => tasks().distinct('title');", "read"],
    ["export async function a() { const [row] = await tasks().aggregate([]).toArray(); return row?.count; }", "read"],
    ["export const a = async (rows: Collection) => (await rows.findOne({}))?.title;", "read"],
    [
      "const connect = (db: Db) => async () => db.collection('a');\nexport const a = async (db: Db) => { const table = connect(db); const rows = await table(); return rows.findOne({}); };",
      "read",
    ],
    [
      "const show = (task: Task) => task.title;\nexport const a = async () => show((await tasks().findOne({}))!);",
      "read",
    ],
    [
      "export async function a() { const [one, two] = await Promise.all([tasks().findOne({}), tasks().findOne({})]); taskSchema.parse(one); return two; }",
      "read",
    ],
    ["const read = async () => tasks().findOne({});\nexport const a = async () => (await read())?.title;", "read"],
    ["export const a = async () => Date.parse((await tasks().findOne({})).at);", "read"],
    ["export const a = async () => tasks().findOne({}).then((task) => task?.title);", "read"],

    ["export const a = async () => taskSchema.parse(await tasks().findOne({}));"],
    ["export const a = async () => z.array(taskSchema).parse(await tasks().find().sort({}).toArray());"],
    ["export async function a() { const task = await tasks().findOne({}); return task && taskSchema.parse(task); }"],
    [
      "export async function a() { const task = await tasks().findOne({}); if (!task) return null; return taskSchema.safeParse(task).data; }",
    ],
    [
      "export async function a() { const task = await tasks().findOne({}); return taskSchema.parse({ ...task, tags: task?.tags ?? [] }); }",
    ],
    [
      "export async function a() { return (await tasks().find().toArray()).map((task) => taskSchema.parse(task).title); }",
    ],
    ["export const a = async () => (await tasks().find().toArray()).map(taskSchema.parse);"],
    ["export async function a() { for await (const task of tasks().find()) send(taskSchema.parse(task)); }"],
    [
      "export async function a() { const { _id, ...rest } = (await tasks().findOne({}))!; return [_id, taskSchema.parse(rest)]; }",
    ],
    [
      "export async function a() { const [one, two] = await Promise.all([tasks().findOne({}), tasks().countDocuments()]); return { one: taskSchema.parse(one), two }; }",
    ],
    [
      "export async function a() { const [read] = await Promise.allSettled([tasks().findOne({})]); if (read.status === 'fulfilled') return taskSchema.parse(read.value); throw read.reason; }",
    ],
    [
      "export async function a() { const task = await within(async (limited) => tasks().findOne({}, limited)); return taskSchema.parse(task); }",
    ],
    [
      "const show = (task: unknown) => taskSchema.parse(task).title;\nexport const a = async () => show(await tasks().findOne({}));",
    ],
    [
      "const show = (all: readonly unknown[]) => all.length;\nexport async function a() { const task = await tasks().findOne({}); return show(task ? [task] : []); }",
    ],
    ["export const a = async () => checked(taskSchema, await tasks().findOne({}));"],
    ["const read = async () => tasks().findOne({});\nexport const a = async () => taskSchema.parse(await read());"],
    ["export const a = async () => z.array(z.string()).parse(await tasks().distinct('title'));"],

    ["export const a = async () => (await tasks().findOne({})) !== null;"],
    ["export const a = async () => Boolean(await tasks().findOne({}));"],
    ["export async function a() { if (await tasks().findOne({})) send(); }"],
    ["export const a = async () => (await tasks().findOne({}))?._id;"],
    ["export const a = async () => (await tasks().find().toArray()).map(({ _id }) => String(_id));"],
    ["export const a = async () => tasks().findOne({}, ID_ONLY);"],
    ["export const a = async () => tasks().findOne({}, { ...ID_ONLY, maxTimeMS: 5 });"],
    ["export const a = async () => tasks().find().project({ _id: 1 }).toArray();"],
    ["export const a = async () => tasks().distinct('_id', {});"],
    ["export const a = async () => tasks().updateOne({}, {});"],
    ["export const a = (all: HandTask[]) => all.find((task) => task.title);"],
    ["export const a = async () => adapter.findOne({ model: 'user' });"],
    [
      "const checkedTasks = defineCollection('tasks', taskSchema);\nexport const a = async () => (await checkedTasks().findOne({}))?.title;",
    ],
  ]));

test("the helper must check what it reads, and lets nothing else in its file through", (t) => {
  const file = "apps/api/src/infra/mongo.ts";
  const unchecked = `export function defineCollection<T extends Document>(name: string) {
  return () => client.db().collection<T>(name);
}
`;
  const cases = [
    [{ [file]: HELPER }],
    [{ [file]: unchecked }, "helper"],
    [{ [file]: `${HELPER}export const first = async () => appDatabase().collection("a").findOne({});\n` }, "read"],
    [
      {
        "apps/api/src/lib/mongo.ts": HELPER.replace(
          "return record === null ? null : schema.parse(record)",
          "return record",
        ),
      },
      "read",
      "read",
    ],
    [{ "apps/api/src/infra/mongo.fixture.ts": unchecked, "apps/api/src/app.test.ts": unchecked }],
    [{ "apps/web/src/lib/mongo.ts": unchecked }],
  ];
  const results = lintEachUntyped(
    t,
    cases.map(([files]) => files),
  );
  for (const [index, [files, ...expected]] of cases.entries())
    deepEqual(kinds(results[index]), expected, JSON.stringify(files));
});

test("a collection made by a helper that checks nothing is still checked", (t) => {
  const [result] = lintEachUntyped(t, [
    {
      "apps/api/src/infra/mongo.ts": `export const defineCollection = <T extends Document>(name: string) => () => client.db().collection<T>(name);\n`,
      [FILE]: `import { defineCollection } from "#/infra/mongo.ts";
interface Doc { title: string }
const tasks = defineCollection<Doc>("tasks");
export const a = async () => (await tasks().findOne({}))?.title;
`,
    },
  ]);
  deepEqual(kinds(result).toSorted(), ["helper", "read", "type"]);
});
