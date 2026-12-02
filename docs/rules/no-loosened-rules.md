# jigo/no-loosened-rules

Design system rules loosened per repo let colours and spacing drift from the theme.

## ❌ Bad

```json apps/web/oxlintrc.json
{ "rules": { "shadcn/no-restyle": ["error", { "allow": ["spacing"] }] } }
```

```tsx apps/web/src/features/task/task-save.tsx
import { Button } from "#/components/ui/button.tsx";

export function TaskSave() {
  return <Button className="px-8">Save</Button>;
}
```

## ✅ Good

```tsx apps/web/src/features/task/task-save.tsx
import { Button } from "#/components/ui/button.tsx";

export function TaskSave() {
  return <Button size="lg">Save</Button>;
}
```
