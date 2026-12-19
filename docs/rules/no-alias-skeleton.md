# jigo/no-alias-skeleton

Rendering the existing skeleton directly keeps the loading layout in one place.

## ❌ Bad

```tsx apps/web/src/features/task/task-skeleton.tsx
export const TaskSkeleton = () => <RowSkeleton count={3} />;
```

## ✅ Good

```tsx apps/web/src/features/task/task-skeleton.tsx
export const TaskSkeleton = () => (
  <div>
    <RowSkeleton count={3} />
  </div>
);
```
