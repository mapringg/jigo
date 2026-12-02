# jigo/no-astro-env

Reading env vars in one module validates them once and keeps them typed.

## ❌ Bad

```ts apps/marketing/src/features/site/site-url.ts
import { SITE_URL } from "astro:env/client";

export const canonical = (path: string) => new URL(path, SITE_URL).href;
```

## ✅ Good

```ts apps/marketing/src/lib/env.ts
import { SITE_URL } from "astro:env/client";

export const env = { siteUrl: SITE_URL };
```

```ts apps/marketing/src/features/site/site-url.ts
import { env } from "#/lib/env.ts";

export const canonical = (path: string) => new URL(path, env.siteUrl).href;
```
