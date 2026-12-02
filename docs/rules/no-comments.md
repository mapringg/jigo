# jigo/no-comments

Comments drift from the code; names and AGENTS.md carry what lasts.

## ❌ Bad

```ts apps/web/src/lib/price.ts
export const total = (price: number, tax: number) => price + tax;
// add the tax to the price
```

## ✅ Good

```ts apps/web/src/lib/price.ts
export const totalWithTax = (price: number, tax: number) => price + tax;
```
