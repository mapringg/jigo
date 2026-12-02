# jigo/no-swallowed-navigation

redirect and notFound work by throwing, so a catch must rethrow them before handling its own error.

## ❌ Bad

```ts apps/web/src/features/task/task-actions.ts
"use server";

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
```

## ✅ Good

```ts apps/web/src/features/task/task-actions.ts
"use server";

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
```
