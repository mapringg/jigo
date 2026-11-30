# Check guardrails

[Ratchet](https://github.com/itsthecsguy/ratchet) runs these blocks as agent hooks. `standard-rules` copies
this file into checkouts whose root `package.json` has `lint` and `test` scripts.

## lint-before-done

Run lint after your last edit.

```rule
when: finish
level: enforce
require: pnpm lint
after: **
ok: edit AGENTS.md -> run pnpm lint -> stop
bad: edit src/a.ts -> stop
bad: run pnpm lint -> edit src/a.ts -> stop
```

## test-before-done

Run the tests after your last edit, and they must pass.

```rule
when: finish
level: enforce
require: pnpm test
after: **
ok: edit src/a.ts -> run pnpm test -> stop
bad: edit src/a.ts -> stop
bad: edit src/a.ts -> fail pnpm test -> stop
```
