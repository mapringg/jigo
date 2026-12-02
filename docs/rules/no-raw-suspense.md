# jigo/no-raw-suspense

One Section boundary gives every streamed part the same fallback and error handling.

## ❌ Bad

```tsx apps/web/src/features/task/task-page.tsx
import { Suspense } from "react";

export function TaskPage() {
  return (
    <Suspense fallback={null}>
      <div />
    </Suspense>
  );
}
```

## ✅ Good

```tsx apps/web/src/components/boundary/section.tsx
export { Suspense as Section } from "react";
```
