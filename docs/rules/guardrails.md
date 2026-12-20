# Agent guardrails

`jigo rules` writes Ratchet checks into `.ratchet/checks.yaml` on install and merges them back each time,
so a `ratchet demote` or a deleted check returns on the next install.

## Checks that run before an agent stops

- `lint-before-done` and `test-before-done` ship when `package.json` has `lint` and `test` scripts.
- `navigation-before-done` ships when it has a `test:navigation` script.
  It stays, since PR CI does not run navigation tests.

## Skipping a check that CI already runs

When CI runs `pnpm lint` or `pnpm test` on every PR, the matching check only repeats it.
CI that runs the tests the change affects, such as `test:changed` or a filtered run with the full suite when shared code changes, is enough to skip `test-before-done`.
Skip it in the root `package.json`, with the reason:

```json
{
  "jigo": {
    "skipChecks": {
      "lint-before-done": "The Check job runs pnpm lint on every PR.",
      "test-before-done": "The Check job runs the tests the change affects on every PR."
    }
  }
}
```

`jigo rules` then writes those checks at `level: shadow`, with the reason in Ratchet's `reason` field. The tracked
`.ratchet/checks.yaml` diff shows the reason, and Ratchet's no-weaken check in CI counts it as a declared weakening.
Only `lint-before-done` and `test-before-done` can be skipped, and only with a reason; `jigo rules` keeps any other
entry and warns.

The skip is a reviewed `package.json` change. `jigo check`, which the `pr` action runs, fails when a tracked
`.ratchet/checks.yaml` lacks or lowers one of these checks and `jigo.skipChecks` does not declare it, and when an entry has no
reason or names a check that cannot be skipped.
