import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint, only, ruleFiles, examples } from "./lint.mjs";

test("next-data keeps *.server.ts out of client components", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-data.server.ts":
      'import "server-only";\nexport const listTasks = async () => [];\n',
    "apps/web/src/features/task/task-picker.tsx":
      '"use client";\nimport { listTasks } from "#/features/task/task-data.server";\nexport const TaskPicker = () => listTasks;\n',
    "apps/web/src/features/task/task-list.tsx":
      'import { listTasks } from "#/features/task/task-data.server";\nexport const TaskList = () => listTasks;\n',
  });
  deepEqual(
    only(result, "no-client-server-import").map((item) => `${item.file}: ${item.message}`),
    [
      "apps/web/src/features/task/task-picker.tsx: Load the data in a Server Component and pass it to this client component as props.",
    ],
  );
});

test("next-data lets client components import types from *.server.ts", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-data.server.ts":
      'import "server-only";\nexport type Task = { id: string };\nexport const listTasks = async () => [];\n',
    "apps/web/src/features/task/task-row.tsx":
      '"use client";\nimport type { Task } from "#/features/task/task-data.server";\nexport const TaskRow = (props: { task: Task }) => props.task.id;\n',
    "apps/web/src/features/task/task-cell.tsx":
      '"use client";\nimport { type Task } from "#/features/task/task-data.server";\nexport type { Task } from "#/features/task/task-data.server";\nexport const TaskCell = (props: { task: Task }) => props.task.id;\n',
  });
  deepEqual(filesWith(result, "no-client-server-import"), []);
});

test("checks direct local imports by exported name and ignores server actions", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task.tsx":
      '"use client"; import {List as Rows} from "#/components/list"; import "./data"; import "server-only"; import View from "./view";',
    "apps/web/src/components/list.tsx": "export const List=async()=> <div/>; export const count=1;",
    "apps/web/src/features/task/data.ts": 'import "server-only";',
    "apps/web/src/features/task/view.tsx": "export default async function View(){return (\n  <div/>\n);}",
    "apps/web/src/app/page.tsx":
      '"use client"; import { count } from "../components/list"; import { Save } from "./task-actions";',
    "apps/web/src/app/task-actions.ts": '"use server"; export async function Save(){}',
  });
  deepEqual(ruleFiles(result, "no-client-server-import"), [
    "apps/web/src/features/task/task.tsx",
    "apps/web/src/features/task/task.tsx",
    "apps/web/src/features/task/task.tsx",
    "apps/web/src/features/task/task.tsx",
  ]);
});

test("no-client-server-import fails the bad example and passes the good one", (t) =>
  examples(t, "no-client-server-import", {
    bad: {
      "apps/web/src/features/task/task.tsx": `"use client";
  import { load } from "./task.server";
  `,
    },
    good: {
      "apps/web/src/features/task/task.tsx": `"use client";
  import type { Task } from "./task.server";
  `,
    },
  }));
