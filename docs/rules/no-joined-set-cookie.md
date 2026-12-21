# jigo/no-joined-set-cookie

headers.get('set-cookie') joins every cookie into one header, which browsers cannot split.

## ❌ Bad

```ts packages/auth/src/forward.ts
export const forward = (from: Response, to: Headers) => to.set("set-cookie", from.headers.get("set-cookie") ?? "");
```

## ✅ Good

```ts packages/auth/src/forward.ts
export const forward = (from: Response, to: Headers) => {
  for (const cookie of from.headers.getSetCookie()) to.append("set-cookie", cookie);
};
```
