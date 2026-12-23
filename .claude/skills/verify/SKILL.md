---
name: verify
description: "Shared rules for every repo's verify-<app> skill: the launcher, driving a local app with agent-browser, proof, evidence and cleanup. Use with the repo's verify-<app> skill whenever you prove a user-facing change."
---

<!-- ratchet: advice -->

# Verify

A repo's `verify-<app>` skill holds only what is specific to its app. This skill holds what every app shares. Read both before the first drive.

## Launcher

Each app has one launcher with exactly four commands, run from the repository root as `node .claude/skills/verify-<app>/scripts/app.mjs <command>`. Anything else an app needs is a helper beside it in `scripts/`:

- `up` starts what the app needs on free ports, migrates and seeds disposable data, signs in a test account and waits until the app is usable. It prints JSON with `ok`, `origins` and `artifactDir`. Done when it exits `0` with `"ok": true`.
- `status` prints the same JSON again and changes nothing.
- `doctor` is read-only and answers "is this run worth driving?". Run it before the first drive, after a failed drive, and whenever something surprises you. Drive again only when every check is `ok`.
- `down` stops only what `up` started and keeps `artifactDir`. Done when it reports nothing left running.

The signed-in origin is served by `scripts/proxy.mjs`, a local proxy that signs in on the server and adds the session, so any browser that opens it is signed in. Never type a password into the browser or screenshot a sign-in form. `artifactDir` sits under `${XDG_CACHE_HOME:-~/.cache}/verification/<repo>/`, outside the repository. Never drive an instance this run did not start. A build does not follow edits: after changing code, run `down`, then `up`.

## Browser

Drive local apps with agent-browser at the version pinned in `mise.toml`. Executor Browse is only for pages that need the owner's own signed-in browser, never for a local app. Start each run with:

```sh
mise exec -- agent-browser skills get core
SESSION="$(mise exec -- agent-browser session id --scope worktree --prefix verify)"
```

Then run every command as `mise exec -- agent-browser --session "$SESSION" <command>`:

- `open <origin><route>` loads a page. When Chrome exits with `No usable sandbox`, add `--args "--no-sandbox"` to the first command that starts the browser.
- `snapshot -i` lists handles as `@eN` refs; act with `click @eN`, `fill @eN "<text>"`, `press <key>`, or `find role <role> click --name "<name>" --exact`. Prefer roles and accessible names to CSS selectors and coordinates.
- `wait --text "<text>"` or `wait --fn "<condition>"` waits for the state that proves a step. Never sleep a fixed time when a condition exists.
- `get text <selector>`, `is checked <selector>`, `eval '<expression>'`, `network requests` and `console` with `errors` read what the page shows, sent and logged.
- `set viewport <width> <height> [scale]` sets the size a recipe names, before the first screenshot.
- `screenshot <path>`, `snapshot -i > <path>` and `record start <path>` with `record stop` capture evidence.

## Feature map

`features/index.md` lists one file per flow, `features/<app>/<flow>.md`, where `<app>` is the folder in `apps/`. Each has an end-to-end test of the same name; the `e2e` skill says how. A flow file starts with a `#` title and a paragraph, then uses exactly `## Pages`, `## Sub-features`, `## How to get to it`, `## Driving it` and `## Gotchas`. Driving steps pair each user action with the handle it uses and the result a user sees. A long flow links step files in `features/<app>/<flow>/`. Read the index, then the files for what the change touches, and drive every entry point they list. Longer notes, and anything without a screen, go in `references/`.

## Proof

- Drive the real user path with clicks, typing and keys. Run page script only to read state.
- Capture the action and the resulting state, not only the final screen.
- Confirm side effects from a second view: reload, reopen from a list, or read the API or database through the launcher.
- Pair every screenshot with a text or snapshot read and a console check; a screenshot only corroborates.
- Report each claim as pass, fail or blocked, with how you saw it and its evidence files. A blocked path names the route tried and the missing precondition. Never report a skipped path as passing.
- A failed run is evidence. Keep its output, and never weaken a recipe to make it pass.

## Evidence

Save screenshots, snapshots, recordings and reads under `<artifactDir>/<feature>/`. For a pull request, follow the [capture](../capture/SKILL.md) skill. For before and after, run `up` in a separate checkout for each side.

## Cleanup

Run `down` after every run, failed ones too. Close the browser session with `close`. Confirm the evidence is still in `artifactDir`.

## Shape

`jigo check` holds every `.claude/skills/verify-<app>/` to this shape:

- `SKILL.md` links this skill where jigo installs it, `../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md`, because CI lints before `.claude/skills/verify` exists. It has exactly `## Launch`, `## Doctor`, `## Drive`, `## Evidence` and `## Cleanup` in that order, and shows `scripts/app.mjs up`, `scripts/app.mjs doctor` and `scripts/app.mjs down`.
- `scripts/app.mjs` exists and is executable, and no skill file shows it with a command other than `up`, `status`, `doctor` or `down`. `scripts/proxy.mjs` serves the signed-in origin. Other helpers sit beside them in `scripts/`, but only a run of `scripts/app.mjs` counts as verifying a UI change.
- `features/index.md` is linked from `SKILL.md`, and every file in `features/` is reachable from it.
- Nothing else sits beside `SKILL.md` except `features/`, `references/` and `scripts/`.
- `.codex/skills/verify-<app>` and `.gemini/skills/verify-<app>` link to `../../.claude/skills/verify-<app>`.
