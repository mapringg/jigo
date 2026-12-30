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

The project has one launcher with exactly four commands, run from the repository root as `bun run app <command>`. They are the same in every project, and each prints one JSON object with `ok`, `status`, `origins` and `artifactDir`:

- `up` starts what the app needs on free ports, migrates and seeds disposable data, signs in a test account and waits until the app is usable. Done when it exits `0` with `"ok": true`. When the run is already up, it says so in `notes` and keeps it.
- `status` prints the same JSON again and changes nothing. With nothing up, it prints `"status": "down"` and exits `0`.
- `doctor` is read-only and answers "is this run worth driving?". Run it before the first drive, after a failed drive, and whenever something surprises you. Drive again only when every entry in `checks` is `ok`.
- `down` stops only what `up` started and keeps `artifactDir`. Done when `leftRunning` is empty.

`status` is `up`, `starting`, `stopping`, `broken`, `down` or `failed`, and `error` says what went wrong. `origins.signedIn` is the address to open: any browser is signed in there.

Rules:

- Every server `up` starts listens on `127.0.0.1` only, and so does one you start by hand. Pass its host flag, or add a host setting to an app without one. `doctor` fails when a port is open on any other address.
- `origins.signedIn` is served by `scripts/proxy.mjs`, a local proxy that signs in on the server and adds the session, so any browser that opens it is signed in. Never type a password into the browser or screenshot a sign-in form.
- Never drive an instance this run did not start. If two runs do not fit side by side, `up` must refuse the second.
- A build does not follow edits: after changing code, run `down`, then `up`.
- Run `down` before you move or delete the checkout: a moved checkout no longer knows its run.
- A service keeps its children in its own process group. `down` does not see a child that leaves it.
- `artifactDir` sits under `${XDG_CACHE_HOME:-~/.cache}/verification/<repo>/`, outside the repository.

`scripts/app.mjs` uses `@mapringg/jigo/e2e/app`. `runApp` starts, checks and stops the services that the project lists. A project that must start them its own way gives its four commands to `runCommands`, which reads the options and prints the JSON. `@mapringg/jigo/e2e/ports` picks free ports, and `@mapringg/jigo/e2e/launcher` starts the app for the end-to-end tests.

A `verify-<project>` skill has these headings, in this order: Launch, Doctor, Drive, Evidence, Cleanup.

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
