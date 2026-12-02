# jigo/no-astro-env

Reading env vars in one module validates them once and keeps them typed.

## ❌ Bad

```ts apps/marketing/src/features/site/site-url.ts
import { SITE_URL } from "astro:env/client";

export const url = SITE_URL;
```

## ✅ Good

```ts apps/marketing/src/lib/env.ts
import { SITE_URL } from "astro:env/client";

export const url = SITE_URL;
```
