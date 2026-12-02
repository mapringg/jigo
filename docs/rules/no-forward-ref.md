# jigo/no-forward-ref

React 19 passes ref as a prop, so forwardRef only adds a wrapper.

## ❌ Bad

```tsx apps/web/src/components/ui/button.tsx
import { forwardRef } from "react";

export const Button = forwardRef<HTMLButtonElement>((props, ref) => <button ref={ref} {...props} />);
```

## ✅ Good

```tsx apps/web/src/components/ui/button.tsx
import type { Ref } from "react";

export function Button(props: { ref?: Ref<HTMLButtonElement> }) {
  return <button ref={props.ref} />;
}
```
