# jigo/no-explicit-prefetch-auto

Links already prefetch automatically by default.

## ❌ Bad

```tsx apps/web/src/features/task/task.tsx
export const Task = () => <Link href="/tasks" prefetch="auto" />;
```

## ✅ Good

```tsx apps/web/src/features/task/task.tsx
export const Task = () => <Link href="/tasks" />;
```
