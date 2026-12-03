---
name: review-jigo
description: Review a pull request or branch against the parts of jigo that require judgment.
---

# Review against jigo

1. Read the installed jigo README and the `AGENTS.md` files that apply to the diff.
2. Diff against `origin/develop`, or `origin/main` when there is no develop branch.
3. Look for redundant code, tests, files, dependencies and agent instructions that lint and types cannot judge. Use the [test-audit](../test-audit/SKILL.md) skill for tests.
4. Report one finding per line as `path:line rule: what to remove or simplify`, or `No findings.`
