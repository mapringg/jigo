# jigo/no-return-types

Inferred return types stay in step with the code; written ones go stale.

## ❌ Bad

```ts apps/web/src/lib/price.ts
export function total(price: number, tax: number): number {
  return price + tax;
}
```

## ✅ Good

```ts apps/web/src/lib/price.ts
export function total(price: number, tax: number) {
  return price + tax;
}
```
