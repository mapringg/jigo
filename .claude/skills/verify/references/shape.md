# Shape

`jigo check` holds every `.claude/skills/verify-<app>/` to this shape:

- `SKILL.md` links the `verify` skill where jigo installs it, `../../../node_modules/@mapringg/jigo/.claude/skills/verify/SKILL.md`, because CI lints before `.claude/skills/verify` exists. It has exactly `## Launch`, `## Doctor`, `## Drive`, `## Evidence` and `## Cleanup` in that order, and shows `scripts/app.mjs up`, `scripts/app.mjs doctor` and `scripts/app.mjs down`.
- `SKILL.md` starts with frontmatter whose `name` is the folder, and a `description`. Every section of it and of a flow file has text.
- `AGENTS.md` links `SKILL.md`.
- `scripts/app.mjs` exists, is executable and has all four commands, and no skill file shows it with a command other than `up`, `status`, `doctor` or `down`. `scripts/proxy.mjs` serves the signed-in origin. Only a run of `scripts/app.mjs` counts as verifying a UI change.
- `features/index.md` is linked from `SKILL.md`, and every file in `features/` is reachable from it.
- Nothing else sits beside `SKILL.md` except `features/`, `references/` and `scripts/`.
- `references/` and `scripts/` hold only the names below and `project/`, and no file is forgotten.
- `.codex/skills/verify-<app>` and `.gemini/skills/verify-<app>` link to `../../.claude/skills/verify-<app>`.

## Folders

```text
verify-<app>/
  SKILL.md
  features/index.md, <app>/<flow>.md, <app>/<flow>/<step>.md
  references/
    launch.md        what `up` starts: ports, data, sign-in, sharing a machine
    environment.md   environment variables and settings
    driving.md       traps and habits when driving the app
    e2e.md           end-to-end tests; every app with pages has it
    api-tests.md     tests of the API
    evals.md         evals of AI answers
    decisions.md     what the owner decided, so nobody reports it as a bug
    project/         topics only this project has, with free names
  scripts/
    app.mjs          the launcher
    proxy.mjs        the signed-in origin
    project/         every helper and config file, with free names
```

- Use a shared name only for its whole topic. A part of a topic, or one service, goes in `project/`.
- `SKILL.md` leads to every reference by links, directly or through another file.
- Every script is named, with its extension, where it is used: in the skill's text, a script that is itself used, `package.json`, a workflow, a test fixture or a repo script. Outside the skill, that file must name `verify-<app>` too. A knip entry does not count.
- Helpers have no tests of their own; `up`, `doctor` and the end-to-end tests prove them.

## Launcher contract

The end-to-end tests start the app through the launcher, with helpers from `@mapringg/jigo/e2e/`:

- `reservePorts` from `ports` picks free ports, so checkouts can run side by side.
- `launcherService` from `launcher` runs `status`, `up` and `down`. `status` must print JSON and exit `0`, with `"status": "down"` when nothing is up. While up, it prints `ok`, `origins` and `up`, the list of arguments it was started with, such as `["up", "--built"]`.
- `serveDoor` from `launcher` reads `origins`, an object with one signed-in origin for each app name.
