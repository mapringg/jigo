# jigo/no-expo-params

Route params parsed by one schema stay typed and consistent across screens.

## ❌ Bad

```ts apps/mobile/src/features/task/task-view.ts
import { useLocalSearchParams } from "expo-router";

export const useTaskId = () => useLocalSearchParams<{ id: string }>().id;
```

## ✅ Good

```ts apps/mobile/src/features/task/task-params.ts
import { useLocalSearchParams } from "expo-router";
import * as z from "zod/mini";

const taskParamsSchema = z.object({ id: z.string() });

export const useTaskParams = () => taskParamsSchema.parse(useLocalSearchParams());
```

```ts apps/mobile/src/features/task/task-view.ts
import { useTaskParams } from "#/features/task/task-params.ts";

export const useTaskId = () => useTaskParams().id;
```
