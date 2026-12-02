# jigo/no-inline-actions

Server Actions are public endpoints, so they live in one named file per feature.

## ❌ Bad

```tsx apps/web/src/features/task/task-form.tsx
export function TaskForm() {
  async function save() {
    "use server";
  }
  return <form action={save} />;
}
```

## ✅ Good

```ts apps/web/src/features/task/task-actions.ts
"use server";

export async function saveTaskAction() {
  return { ok: true };
}
```
