# AGENTS.md

## Rules

- Land every change on main through a pull request; GitHub rejects direct pushes to main.
- Release only by merging: main gets a patch, or a minor or major from the PR label.
- Leave versions, tags, npm publishes and GitHub releases to the release workflow.
- Run `pnpm lint`, `pnpm format:check`, `pnpm knip` and `pnpm test` after your last edit.
- Before writing a plugin rule, check Oxlint's built-in rules and use one if it covers the case.
- To allow an API or import only in the file that owns it, add a row to the owners table.
- End each rule message with one sentence that says what to write instead.
- Give each new rule its own module and its own test file.
- Name adopter repos repo-a, repo-b and repo-c in anything public, never their real names.

## Sources

- See the [workflow](.claude/rules/workflow.md), [checks](.claude/rules/checks.md) and [release](.claude/rules/release.md) guardrails for what Ratchet blocks.
- Use the [adopt-standard](.claude/skills/adopt-standard/SKILL.md) skill when setting up a repo.
- Use the [capture](.claude/skills/capture/SKILL.md) skill when preparing pull request evidence.
- Use the [pr](.claude/skills/pr/SKILL.md) skill when writing a pull request.
- Use the [review-standard](.claude/skills/review-standard/SKILL.md) skill when reviewing a diff for simplifications.
- Use the [test-audit](.claude/skills/test-audit/SKILL.md) skill before a migration or broad refactor.
