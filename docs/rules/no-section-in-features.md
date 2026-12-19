# jigo/no-section-in-features

Routes own loading boundaries so features can stream independently.

Dialogs, modals, ordered reveals and client modules other than *-page files can manage local loading.

## ❌ Bad

```tsx apps/web/src/features/task/task-page.tsx
export function TasksPage() {
  return (
    <Section fallback={<Skeleton />}>
      <Tasks />
    </Section>
  );
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-page.tsx
export function TasksPage() {
  return <Tasks />;
}
```
