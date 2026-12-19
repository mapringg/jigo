# jigo/no-null-fallback

Visible content needs a skeleton while it loads.

Redirects, gates, route flags, ordered reveal slots and route layout or template chrome can stay hidden.

## ❌ Bad

```tsx apps/web/src/app/page.tsx
export default function Page() {
  return (
    <Section fallback={null}>
      <Tasks />
    </Section>
  );
}
```

## ✅ Good

```tsx apps/web/src/app/page.tsx
export default function Page() {
  return (
    <Section fallback={<TasksSkeleton />}>
      <Tasks />
    </Section>
  );
}
```
