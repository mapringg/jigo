# jigo/no-action-as-prop

Client components import actions directly so server parents have fewer props to pass.

## ❌ Bad

```tsx apps/web/src/features/task/task.tsx
import { save } from "./task-actions";
export const Task = () => <Editor saveAction={save} />;
```

## ✅ Good

```tsx apps/web/src/features/task/task.tsx
"use client";
import { save } from "./task-actions";
export const Editor = () => <form action={save} />;
```
