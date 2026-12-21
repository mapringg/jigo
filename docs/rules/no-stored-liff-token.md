# jigo/no-stored-liff-token

Browser storage outlives the LIFF session and any script on the page can read it.

## ❌ Bad

```json apps/liff/package.json
{ "dependencies": { "@line/liff": "2.32.1", "vite": "7.0.0" } }
```

```ts apps/liff/src/lib/token.ts
export const saveToken = (token: string) => localStorage.setItem("token", token);
```

## ✅ Good

```json apps/liff/package.json
{ "dependencies": { "@line/liff": "2.32.1", "vite": "7.0.0" } }
```

```ts apps/liff/src/lib/token.ts
let current: string | undefined;

export const saveToken = (token: string) => {
  current = token;
};

export const readToken = () => current;
```

The rule applies only in a package whose `package.json` depends on `@line/liff`.
