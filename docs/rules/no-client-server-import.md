# jigo/no-client-server-import

Client code receives server data through props so server modules stay out of the browser.

## ❌ Bad

```tsx apps/web/src/features/task/task.tsx
"use client";
import { load } from "./task.server";
```

## ✅ Good

```tsx apps/web/src/features/task/task.tsx
"use client";
import type { Task } from "./task.server";
```
