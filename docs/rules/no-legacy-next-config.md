# jigo/no-legacy-next-config

Cache Components replaces the experimental caching flags.

## ❌ Bad

```ts apps/web/next.config.ts
export default { experimental: { ppr: true } };
```

## ✅ Good

```ts apps/web/next.config.ts
export default { cacheComponents: true };
```
