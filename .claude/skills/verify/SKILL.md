---
name: verify
description: "Shared rules for every repo's verify-<project> skill: start, drive, prove and clean up. Use it with that skill whenever you prove a user-facing change."
---

# Verify

Read the repo's `verify-<project>` skill too.

## Launch

From the root, run `bun run app up`, and follow the `notes` that it prints. Use made-up data only, never live data.

## Drive

Open a page with the whole `agent-browser` command from the `notes`. The tests in `apps/<app>/e2e/<route>/` show how a page is used.

## Proof

- Confirm each save from a second view, such as a reload or the API.
- Report each claim as pass, fail or blocked, with its evidence.

## Cleanup

Run `bun run app down` after every run that you started, failed ones too, and before the browser tests. Leave a run that was already up. Close the browser session. Stop nothing by process name.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](LICENSE).
