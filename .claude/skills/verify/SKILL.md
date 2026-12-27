---
name: verify
description: "Shared rules for every repo's verify-<project> skill: the launcher, driving a local app, proof and cleanup. Use with the repo's verify-<project> skill whenever you prove a user-facing change."
---

# Verify

A repo's `verify-<project>` skill holds only what is specific to it. Read both before the first drive. It has only these files:

- `SKILL.md`
- `scripts/app.mjs`, the launcher, and `scripts/proxy.mjs`
- `scripts/services/<name>.mjs`, one fake for each outside service, named after the API's `src/repositories/<name>.ts`

Other parts of the launcher go in the root `scripts/`, named after what they do.

## Launcher

The project has one launcher with exactly four commands, run from the repository root as `bun .claude/skills/verify-<project>/scripts/app.mjs <command>`:

- `up` starts what the app needs on free ports, migrates and seeds disposable data, signs in a test account and waits until the app is usable. It prints JSON with `ok`, `origins` and `artifactDir`. Done when it exits `0` with `"ok": true`.
- `status` prints the same JSON again and changes nothing. With nothing up, it prints `"status": "down"` and exits `0`.
- `doctor` is read-only and answers "is this run worth driving?". Run it before the first drive, after a failed drive, and whenever something surprises you. Drive again only when every check is `ok`.
- `down` stops only what `up` started and keeps `artifactDir`. Done when it reports nothing left running.

Rules:

- Every server `up` starts listens on `127.0.0.1` only, and so does one you start by hand. Pass its host flag, or add a host setting to an app without one. `doctor` fails when a port is open on any other address.
- The signed-in origin is served by `scripts/proxy.mjs`, a local proxy that signs in on the server and adds the session, so any browser that opens it is signed in. Never type a password into the browser or screenshot a sign-in form.
- Never drive an instance this run did not start. If two runs do not fit side by side, `up` must refuse the second.
- A build does not follow edits: after changing code, run `down`, then `up`.
- `artifactDir` sits under `${XDG_CACHE_HOME:-~/.cache}/verification/<repo>/`, outside the repository.

`@mapringg/jigo/e2e/ports` picks free ports, and `@mapringg/jigo/e2e/launcher` starts the app for the end-to-end tests.

## Drive

Use agent-browser at the version pinned in `mise.toml`; `mise exec -- agent-browser skills get core` prints its guide. Give each worktree its own session. Add `--args "--no-sandbox"` only where Chrome has no usable sandbox, and open only local apps with it. Executor Browse is only for pages that need the owner's own signed-in browser, never for a local app.

## Proof

- Drive the real user path with clicks, typing and keys. Run page script only to read state.
- Capture the action and the resulting state, not only the final screen.
- Confirm side effects from a second view: reload, reopen from a list, or read the API or database through the launcher.
- Pair every screenshot with a text or snapshot read and a console check; a screenshot only corroborates.
- Report each claim as pass, fail or blocked, with how you saw it and its evidence files. A blocked path names the route tried and the missing precondition. Never report a skipped path as passing.
- For before and after, run `up` in a separate checkout for each side.
- Check what a test mode really skips; do not trust its name.
- A failed run is evidence. Keep its output, and never weaken a recipe to make it pass. When the recipe is wrong, correct the recipe, not the product code.

## Cleanup

Run `down` after every run, failed ones too. Stop only what `up` started, never by process name, and never delete evidence. Close the browser session. Then list the processes and open ports yourself, and check that the evidence is still there. Keep scratch scripts and logs in `artifactDir`, never directly in `/tmp`.

Adapted from pstack by Lauren Tan, MIT, see [LICENSE](LICENSE).
