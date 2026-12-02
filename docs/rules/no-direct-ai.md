# jigo/no-direct-ai

One AI module keeps model choice, keys and limits in a single place.

## ❌ Bad

```ts apps/api/src/features/notes/service.ts
import { generateText } from "ai";

export const summarise = generateText;
```

## ✅ Good

```ts apps/api/src/features/notes/service.ts
import { summarise as run } from "#/lib/ai.ts";

export const summarise = run;
```
