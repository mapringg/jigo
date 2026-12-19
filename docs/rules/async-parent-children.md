# jigo/async-parent-children

An async parent can delay its children while it waits for data.

This warning skips client modules.

## ❌ Bad

```tsx apps/web/src/features/task/frame.tsx
export async function Frame({ children }) {
  await load();
  return <main>{children}</main>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/frame.tsx
export function Frame({ children }) {
  return (
    <main>
      <Status />
      {children}
    </main>
  );
}
```
