---
name: verify
description: "Shared rules for every repo's verify-<project> skill: the launcher, driving a local app, proof and cleanup. Use with the repo's verify-<project> skill whenever you prove a user-facing change."
---

# Verify

The repo's `verify-<project>` skill holds what is specific to it. Read both first.

## Launcher

Run `bun run app <command>` from the repository root. Each command prints JSON with `ok`, `status`, `origins` and `artifactDir`:

- `up` starts the app on free ports with made-up data and a signed-in test account. Never connect it to live data.
- `status` prints the same again.
- `doctor` says whether the run is worth driving. Run it when the app was already up, or after a surprise.
- `down` stops what `up` started. Done when `leftRunning` is empty.

Open `origins.signedIn`, where any browser is already signed in, unless the project skill names another address. After changing code, run `down`, then `up`: a build does not follow edits. Run `down` before you move or delete the checkout.

When you change the launcher: listen on `127.0.0.1` only, and build it with `@mapringg/jigo/e2e/app`. An app that `runApp` starts gets only basics from the shell, such as `PATH`, `HOME` and `CI`. Give every other setting in its `env`, or name it in `inherit` to pass it on. Its files, in `.claude/skills/verify-<project>/`, are `scripts/app.mjs`, `scripts/proxy.mjs` and one `scripts/services/<name>.mjs` for each `apps/<api>/src/repositories/<name>.ts` it fakes.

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

Run `down` after every run, failed ones too, and close the browser session. Stop nothing by process name. Keep scratch files and evidence in `artifactDir`.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](LICENSE).
