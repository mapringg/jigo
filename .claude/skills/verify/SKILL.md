---
name: verify
description: "Shared rules for every repo's verify-<project> skill: the launcher, driving a local app, proof and cleanup. Use with the repo's verify-<project> skill whenever you prove a user-facing change."
---

# Verify

The repo's `verify-<project>` skill holds what is specific to it. Read both first.

## Launcher

From the repository root, run `bun run app up`, `status`, `doctor` or `down`, and follow the `notes` that it prints. Use made-up data only, never live data.

While you write, `up --dev` follows the edits of each service that has a `dev` command. Use plain `up` for the proof.

Open `origins.signedIn`, unless the project skill names another address.

## Drive

The end-to-end tests of a page, in `apps/<app>/e2e/<route>/`, show how it is used. Run `down` before you run them.

Use agent-browser; `mise exec -- agent-browser --help` lists its commands. Give each worktree its own session. Add `--args "--no-sandbox"` only where Chrome has no usable sandbox, and only for local apps.

## Proof

- Use clicks, typing and keys as a person would. Run page script only to read state.
- Confirm each save from a second view, such as a reload or the API. A screenshot alone proves nothing.
- Report each claim as pass, fail or blocked, with its evidence. Never report a skipped path as passing.
- For before and after, run `up` in a separate checkout for each side.
- Never weaken a check to make it pass.

## Cleanup

Run `down` after every run, failed ones too, and before you move or delete the checkout. Close the browser session. Stop nothing by process name. Keep scratch files and evidence in `artifactDir`.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](LICENSE).
