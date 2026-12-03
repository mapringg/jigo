---
name: test-audit
description: Audit existing tests before a migration or broad refactor. Decide what to keep, rewrite, trim, move, or delete.
---

# Audit tests

Keep one test owner per behavior, asserting outcomes through the public interface. Keep tests for:

- API routes exercised through Hono `testClient` with the app's real test database.
- Authorization decisions, including who cannot perform an action.
- External formats the app parses or produces, such as payloads, webhooks, emails, exports and migrations.
- Domain logic with real branches, as tables of inputs and expected outputs.
- Regressions for real bugs with a non-obvious cause, named after the bug.
- Five to ten critical end-to-end journeys per app in `apps/<app>/e2e`.

Remove snapshots, sleep and polling tests, call-count-only and render-only assertions, duplicates, and tests of
framework behavior, trivial constants or code being removed. Use MSW for HTTP doubles; rewrite a valuable test that
uses an internal mock to assert the contract at its boundary.

Record what to keep, rewrite, trim, move or delete, naming the surviving test for removed duplicates. Check that
authorization, money, data integrity and external contracts keep coverage. Apply the removals before lint autofix.
