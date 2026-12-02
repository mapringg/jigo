# jigo/no-expo-params

Route params parsed by one schema stay typed and consistent across screens.

## ❌ Bad

```ts apps/mobile/src/features/task/task-view.ts
import { useLocalSearchParams } from "expo-router";

export const useTaskParams = useLocalSearchParams;
```

## ✅ Good

```ts apps/mobile/src/features/task/task-params.ts
import { useLocalSearchParams } from "expo-router";

export const useTaskParams = useLocalSearchParams;
```
