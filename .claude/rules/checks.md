# Check guardrails

Standard copies this file into every repo that uses it; edit it in Standard.

## lint-before-done

Run lint after your last code change.

```rule
when: finish
level: enforce
require: pnpm lint
say: Run pnpm lint from the repo root; mise run and --filter forms do not count.
after: **/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts,json,css,astro,vue}
ok: edit src/a.ts -> run pnpm lint -> stop
ok: edit README.md -> stop
bad: edit src/a.ts -> stop
bad: run pnpm lint -> edit src/a.ts -> stop
```

## test-before-done

Run the tests after your last code change, and they must pass.

```rule
when: finish
level: enforce
require: pnpm test
say: Run pnpm test from the repo root and fix what fails; mise run and --filter forms do not count.
after: **/*.{ts,tsx,js,jsx,mjs,cjs,mts,cts,json,css,astro,vue}
ok: edit src/a.ts -> run pnpm test -> stop
ok: edit docs/guide.md -> stop
bad: edit src/a.ts -> stop
bad: edit src/a.ts -> fail pnpm test -> stop
```
