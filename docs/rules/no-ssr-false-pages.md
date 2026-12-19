# jigo/no-ssr-false-pages

Keeping browser-only widgets in separate client files lets the server render the rest of the page.

The rule checks the app directory and feature page roots.

## ❌ Bad

```tsx apps/web/src/features/task/task-page.tsx
import dynamic from "next/dynamic";
const Chart = dynamic(() => import("./chart"), { ssr: false });
```

## ✅ Good

```tsx apps/web/src/features/task/task-page.tsx
import dynamic from "next/dynamic";
const Chart = dynamic(() => import("./chart"));
```
