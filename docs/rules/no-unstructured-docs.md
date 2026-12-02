# jigo/no-unstructured-docs

Short, sectioned AGENTS.md files give agents rules they can follow and check.

## ❌ Bad

```md AGENTS.md
Remember to run the tests before you push.

## Notes

### Commits

- Keep the commits small.
```

```ts src/index.ts
export const ready = true;
```

## ✅ Good

```md AGENTS.md
# AGENTS.md

## Rules

- Run `pnpm test` before you push.
```

```ts src/index.ts
export const ready = true;
```
