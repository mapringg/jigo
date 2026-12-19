# jigo/no-bloated-agent-docs

Agent text that restates a check, never loads or never gets opened costs every task context and goes stale.

## ❌ Bad

```md AGENTS.md
# AGENTS.md

## Rules

- Never force-push a shared branch.
```

```md .claude/skills/deploy/SKILL.md
# Deploy

Run the deploy script and watch the rollout.
```

```md .claude/skills/deploy/references/old.md
# Old notes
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

```md .claude/skills/deploy/SKILL.md
---
name: deploy
description: Deploy the app and confirm the rollout. Use when asked to deploy or ship to production.
---

# Deploy

Run the deploy script, then follow [rollback](references/rollback.md) if the health check fails.
```

```md .claude/skills/deploy/references/rollback.md
# Rollback

Redeploy the previous release and confirm the health check passes.
```

```ts src/index.ts
export const ready = true;
```
