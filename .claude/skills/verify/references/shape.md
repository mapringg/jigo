# Shape

`jigo check` holds every `.claude/skills/verify-<app>/` to this shape:

- `SKILL.md` links the `verify` skill where jigo installs it, `../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md`, because CI lints before `.claude/skills/verify` exists. It has exactly `## Launch`, `## Doctor`, `## Drive`, `## Evidence` and `## Cleanup` in that order, and shows `scripts/app.mjs up`, `scripts/app.mjs doctor` and `scripts/app.mjs down`.
- `SKILL.md` starts with frontmatter whose `name` is the folder, and a `description`. Every section of it and of a flow file has text.
- `AGENTS.md` links `SKILL.md`.
- `scripts/app.mjs` exists, is executable and has all four commands, and no skill file shows it with a command other than `up`, `status`, `doctor` or `down`. `scripts/proxy.mjs` serves the signed-in origin. Other helpers sit beside them in `scripts/`, but only a run of `scripts/app.mjs` counts as verifying a UI change.
- `features/index.md` is linked from `SKILL.md`, and every file in `features/` is reachable from it.
- Nothing else sits beside `SKILL.md` except `features/`, `references/` and `scripts/`.
- `.codex/skills/verify-<app>` and `.gemini/skills/verify-<app>` link to `../../.claude/skills/verify-<app>`.

## Launcher contract

The end-to-end tests start the app through the launcher, with helpers from `@mapringg/jigo/e2e/`:

- `reservePorts` from `ports` picks free ports, so checkouts can run side by side.
- `launcherService` from `launcher` runs `status`, `up` and `down`. `status` must print JSON and exit `0`, with `"status": "down"` when nothing is up. While up, it prints `ok`, `origins` and `up`, the list of arguments it was started with, such as `["up", "--built"]`.
- `serveDoor` from `launcher` reads `origins`, an object with one signed-in origin for each app name.
