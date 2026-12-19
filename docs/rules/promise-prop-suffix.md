# jigo/promise-prop-suffix

A Promise suffix tells callers which props still need to resolve.

## ❌ Bad

```tsx apps/web/src/features/task/task.tsx
type TaskProps = { task: Promise<Task> };
```

## ✅ Good

```tsx apps/web/src/features/task/task.tsx
type TaskProps = { taskPromise: Promise<Task> };
```
