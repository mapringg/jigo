# jigo/no-stray-files

Files in known places let people and agents find code without searching.

## ❌ Bad

```tsx apps/web/src/app/page.tsx
export default function Page() {
  return null;
}
```

```ts apps/web/src/utils/format.ts
export const format = (value: string) => value.trim();
```

## ✅ Good

```tsx apps/web/src/app/page.tsx
export default function Page() {
  return null;
}
```

```ts apps/web/src/lib/format.ts
export const format = (value: string) => value.trim();
```
