# jigo/no-document-cookie

Cookie parsing and attributes are easy to get wrong, so one helper owns them.

## ❌ Bad

```ts apps/web/src/features/task/task-read.ts
export const read = () => document.cookie;
```

## ✅ Good

```ts apps/web/src/lib/cookie.browser.ts
export const read = () => document.cookie;
```
