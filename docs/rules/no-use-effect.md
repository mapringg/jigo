# jigo/no-use-effect

Effects that sync state cause extra renders; derive values while rendering instead.

## ❌ Bad

```tsx apps/web/src/features/task/task-title.tsx
import { useEffect } from "react";

export function TaskTitle(props: { title: string }) {
  useEffect(() => {
    document.title = props.title;
  }, [props.title]);
  return <h1>{props.title}</h1>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-title.tsx
export function TaskTitle(props: { title: string }) {
  return <h1>{props.title}</h1>;
}
```
