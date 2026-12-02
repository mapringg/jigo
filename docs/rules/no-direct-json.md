# jigo/no-direct-json

One JSON module parses with a schema, so bad input fails where it enters.

## ❌ Bad

```ts apps/api/src/features/notes/service.ts
export const readNote = (text: string) => globalThis.JSON.parse(text);
```

## ✅ Good

```ts apps/api/src/features/notes/service.ts
import { parseJson } from "#/lib/json.ts";

export const readNote = (text: string) => parseJson(text);
```
