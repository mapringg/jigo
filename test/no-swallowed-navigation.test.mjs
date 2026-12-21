import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { filesWith, lint, examples } from "./lint.mjs";

const body = (first) =>
  `export async function run(work: () => Promise<void>) {\n  try {\n    await work();\n  } catch (error) {\n    ${first}\n    throw new Error("failed", { cause: error });\n  }\n}\n`;

test("server code rethrows Next navigation errors first in every catch", (t) => {
  const rethrow = 'import { unstable_rethrow } from "next/navigation";\n';
  const result = lint(t, {
    "apps/web/src/features/task/task-actions.ts": `"use server";\n${body("console.info(error);")}`,
    "apps/web/src/features/task/task-data.server.ts": `${rethrow}${body("unstable_rethrow(error);")}`,
    "apps/web/src/app/tasks/route.ts": `${rethrow}${body("unstable_rethrow(other);")}`,
    "apps/web/src/features/task/task-form.tsx": `"use client";\n${body("console.info(error);")}`,
    "apps/liff/src/features/task/task-data.server.ts": body("console.info(error);"),
  });
  deepEqual(filesWith(result, "no-swallowed-navigation"), [
    "apps/web/src/app/tasks/route.ts",
    "apps/web/src/features/task/task-actions.ts",
  ]);
});

test("no-swallowed-navigation fails the bad example and passes the good one", (t) =>
  examples(t, "no-swallowed-navigation", {
    bad: {
      "apps/web/src/features/task/task-actions.ts": `"use server";
  
  import { redirect } from "next/navigation";
  
  import { saveTask } from "#/features/task/task-data.server.ts";
  
  export async function saveTaskAction() {
    try {
      await saveTask();
      redirect("/tasks");
    } catch (error) {
      return { error: String(error) };
    }
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-actions.ts": `"use server";
  
  import { redirect, unstable_rethrow } from "next/navigation";
  
  import { saveTask } from "#/features/task/task-data.server.ts";
  
  export async function saveTaskAction() {
    try {
      await saveTask();
      redirect("/tasks");
    } catch (error) {
      unstable_rethrow(error);
      return { error: String(error) };
    }
  }
  `,
    },
  }));
