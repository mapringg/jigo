# jigo/no-plain-action-props

An Action suffix tells callers a prop is async, so they run it in a transition.

## ❌ Bad

```tsx apps/web/src/features/task/task-button.tsx
type TaskButtonProps = { onSave: () => Promise<void> };

export function TaskButton({ onSave }: TaskButtonProps) {
  return <button formAction={onSave}>Save</button>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-button.tsx
type TaskButtonProps = { saveAction: () => Promise<void> };

export function TaskButton({ saveAction }: TaskButtonProps) {
  return <button formAction={saveAction}>Save</button>;
}
```
