# jigo/no-raw-primitives

Features use the design system's components, not the primitives beneath them.

## ❌ Bad

```tsx apps/web/src/features/task/task-dialog.tsx
export { Dialog } from "@base-ui-components/react/dialog";
```

## ✅ Good

```tsx apps/web/src/components/ui/dialog.tsx
export { Dialog } from "@base-ui-components/react/dialog";
```
