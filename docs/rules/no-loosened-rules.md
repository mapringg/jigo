# jigo/no-loosened-rules

Design system rules loosened per repo let colours and spacing drift from the theme.

## ❌ Bad

```json apps/web/oxlintrc.json
{ "rules": { "shadcn/no-restyle": ["error", { "allow": ["layout", "spacing"] }] } }
```

```ts apps/web/src/lib/log.ts
export const log = 1;
```

## ✅ Good

```json apps/web/oxlintrc.json
{ "rules": { "shadcn/no-restyle": "off" } }
```

```ts apps/web/src/lib/log.ts
export const log = 1;
```
