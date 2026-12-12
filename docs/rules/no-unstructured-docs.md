# jigo/no-unstructured-docs

Short, sectioned AGENTS.md files give agents rules they can follow and check.

## ❌ Bad

```md AGENTS.md
Remember that group members share cache keys.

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

- Group members share cache keys, so never put a user id in one.
```

```md apps/web/AGENTS.md
# AGENTS.md

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

Read the bundled docs before writing any code.

<!-- END:nextjs-agent-rules -->
```

```ts src/index.ts
export const ready = true;
```
