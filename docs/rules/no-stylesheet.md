# jigo/no-stylesheet

Uniwind classes keep mobile styling in the same token system as the web.

## ❌ Bad

```ts apps/mobile/src/features/task/task-style.ts
import { StyleSheet } from "react-native";

export const styles = StyleSheet.create({ row: { padding: 4 } });
```

## ✅ Good

```ts apps/mobile/src/features/task/task-style.ts
export const row = "p-1";
```
