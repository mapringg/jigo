# jigo/no-multiple-reducers

One reducer per component keeps every state change in one tested union.

## ❌ Bad

```tsx apps/web/src/features/task/task-view.tsx
import { useReducer } from "react";

export function TaskView() {
  const [count] = useReducer((state: number) => state + 1, 0);
  return <p>{count}</p>;
}
```

## ✅ Good

```ts apps/web/src/features/task/task-state.ts
export const taskReducer = (state: number, action: { type: "inc" }) => (action.type === "inc" ? state + 1 : state);
```

```tsx apps/web/src/features/task/task-view.tsx
import { useReducer } from "react";

import { taskReducer } from "#/features/task/task-state";

export function TaskView() {
  const [count] = useReducer(taskReducer, 0);
  return <p>{count}</p>;
}
```
