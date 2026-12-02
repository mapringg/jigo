# jigo/no-raw-primitives

Features use the design system's components, not the primitives beneath them.

## ❌ Bad

```tsx apps/web/src/features/task/task-dialog.tsx
import { Dialog } from "@base-ui-components/react/dialog";

export function TaskDialog() {
  return <Dialog.Root />;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-dialog.tsx
import { Dialog } from "#/components/ui/dialog.tsx";

export function TaskDialog() {
  return <Dialog />;
}
```
