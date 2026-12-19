# jigo/no-route-props-in-features

Passing individual values keeps feature components independent of the route.

## ❌ Bad

```tsx apps/web/src/features/task/task.tsx
export function Task({ params }: TaskProps) {
  return <Row id={params.id} />;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task.tsx
export function Task({ id }: TaskProps) {
  return <Row id={id} />;
}
```
