# jigo/no-use-state

One reducer per component keeps state changes in one tested place instead of scattered setters.

## ❌ Bad

```tsx apps/web/src/features/task/task-view.tsx
import { useState } from "react";

export function TaskView() {
  const [open, setOpen] = useState(false);
  return <button onClick={() => setOpen(!open)}>{String(open)}</button>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-view.tsx
import { useReducer } from "react";

import { taskReducer } from "#/features/task/task-state.ts";

export function TaskView() {
  const [state, dispatch] = useReducer(taskReducer, { open: false });
  return <button onClick={() => dispatch({ type: "toggle" })}>{String(state.open)}</button>;
}
```
