# Agent guardrails

`jigo rules` writes Ratchet checks into `.ratchet/checks.yaml` on install and merges them back each time,
so a `ratchet demote` or a deleted check returns on the next install.
Ratchet holds only code rules lint cannot enforce. It never gates Git commands or permissions, and CI runs lint and the tests.

## Checks and what turns each on

| Check                       | Ships when                                                                              | Blocks                                                                                   |
| --------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `no-oversized-agent-docs`   | always                                                                                  | an AGENTS.md or CLAUDE.md over 1000 bytes, or a top-level skill file over 6000           |
| `no-untested-navigation`    | `package.json` has a `test:navigation` script                                           | finishing after a web change without `pnpm test:navigation`, since PR CI does not run it |
| `no-stale-api-types`        | another workspace package depends on `apps/api`, whose types come from its build output | finishing after a route change without rebuilding the API the clients read types from    |
| `no-unverified-ui`          | `.claude/skills/verify-*/scripts/` has a script                                         | finishing after a user-visible change without running the verify skill's scripts         |
| `no-destructive-migrations` | a drizzle migrations folder with `meta/_journal.json` exists                            | a migration that drops, renames or rebuilds a table                                      |
| `no-uncataloged-versions`   | `pnpm-workspace.yaml` has a catalog                                                     | a version pinned in a workspace `package.json` instead of `catalog:`                     |
| `no-inline-deploy-jobs`     | `.github/workflows/deploy.yml` exists                                                   | a `deploy-*.yml` job that runs its own steps instead of calling `deploy.yml`             |
| `no-hosted-runners`         | the default branch's workflows already use `runs-on: office`                            | a workflow moved to a hosted runner                                                      |

`no-destructive-migrations` exists because a deploy migrates first while the old Worker still serves, and drizzle-kit's
table rebuild deletes the rows that reference the table. `no-hosted-runners` reads the workflows on `origin`'s default
branch, so a PR that moves every workflow off `office` still meets it.

## Retired checks

`jigo rules` deletes these ids from `.ratchet/checks.yaml`. It deletes a repo's own copy of a renamed check only once the new check turns on in that repo, and warns until then:

- The Git workflow checks `no-force-push`, `no-push-default-branch`, `no-merge-into-branch`, `branch-name` and
  `no-ratchet-override`, and the CI duplicates `lint-before-done` and `test-before-done`.
- `agent-doc-budget`, `navigation-before-done`, `api-rebuild-after-routes`, `verify-user-visible`,
  `migrations-only-add`, `catalog-versions`, `deploy-uses-reusable-workflow`, `checks-on-office-runner` and
  `office-runner`, renamed to the checks above.
- `bangkok-day`, `keep-each-set-cookie`, `liff-token-in-memory`, `mobile-flashlist`, `mobile-uncontrolled-inputs`
  and `web-e2e-stable-locators`, now the lint rules `jigo/no-utc-day-slice`, `jigo/no-joined-set-cookie`,
  `jigo/no-stored-liff-token`, `jigo/no-flatlist`, `jigo/no-controlled-inputs` and `jigo/no-unawaited-navigation`.

Ratchet's no-weaken check in CI fails a deleted check, so the `ratchet` action accepts the deletion of a retired id and
prints why. It fails any other deletion.

## Removing Ratchet

Delete `.ratchet/` and the `jigo ratchet` hooks in `.claude/settings.json` and `.codex/hooks.json`. With no tracked
`.ratchet/checks.yaml`, the `ratchet` action skips `ratchet check` and still lints the agent guidance, and
`jigo check` stops requiring the action.
