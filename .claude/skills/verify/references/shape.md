# Shape

`jigo check` holds every `.claude/skills/verify-<app>/` to this shape:

- `SKILL.md` links the `verify` skill where jigo installs it, `../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md`, because CI lints before `.claude/skills/verify` exists. It has exactly `## Launch`, `## Doctor`, `## Drive`, `## Evidence` and `## Cleanup` in that order, and shows `scripts/app.mjs up`, `scripts/app.mjs doctor` and `scripts/app.mjs down`.
- `scripts/app.mjs` exists and is executable, and no skill file shows it with a command other than `up`, `status`, `doctor` or `down`. `scripts/proxy.mjs` serves the signed-in origin. Other helpers sit beside them in `scripts/`, but only a run of `scripts/app.mjs` counts as verifying a UI change.
- `features/index.md` is linked from `SKILL.md`, and every file in `features/` is reachable from it.
- Nothing else sits beside `SKILL.md` except `features/`, `references/` and `scripts/`.
- `.codex/skills/verify-<app>` and `.gemini/skills/verify-<app>` link to `../../.claude/skills/verify-<app>`.
