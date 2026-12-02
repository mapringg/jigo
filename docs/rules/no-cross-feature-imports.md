# jigo/no-cross-feature-imports

Features that import each other tangle; routes are where features meet.

## ❌ Bad

```tsx apps/web/src/features/task/task-board.tsx
import { UserCard } from "#/features/user/user-card.tsx";

export const taskBoard = [UserCard];
```

## ✅ Good

```tsx apps/web/src/features/task/task-board.tsx
import { Button } from "#/components/ui/button.tsx";
import { log } from "#/lib/log.ts";

export const taskBoard = [Button, log];
```
