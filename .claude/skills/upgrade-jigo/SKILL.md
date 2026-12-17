---
name: upgrade-jigo
description: Upgrade a repository to a newer @mapringg/jigo tag, or adopt it for the first time, with a passing baseline commit and one reviewable commit per rule.
---

# Upgrade jigo

## Commit a passing baseline

1. Confirm `pnpm lint` passes on the current version; fix or report a failure first.
2. A repo still on `@mapringg/standard` runs `pnpm create jigo` first, merges its setup PR and pulls. Point `@mapringg/jigo` at the new tag and pin `jscpd`, `knip`, `oxfmt`, `oxlint` and `tsrs` to its `peerDependencies`, then `pnpm install`.
3. Apply what the installed [adopt-jigo](../adopt-jigo/SKILL.md) skill calls for. Run `.github/check.sh` in CI and replace hand-written steps with the `pr`, `setup` and `leaks` actions, pinned to the new tag's SHA. From before v2.5.0, remove `edited` from `on.pull_request.types`, remove the `reuse` step and its conditions, and grant `pull-requests: read` in that same commit. From before v2.2.0, rename `check-pr` to `pr` in the same commit as the new SHA, since a Dependabot bump alone fails. If the repo has a formal verification skill, such as a TLA+ model or Lean 4 proof, set `"jigo": { "formalVerification": true }` in the root `package.json` and run `pnpm exec jigo rules` to keep the pstack skills that maintain it.
4. Set each newly failing rule to `"off"` in the root `.oxlintrc.json`, including in an override with the same `files` when a jigo override turns it back on.
5. Commit the dependency, config and setup changes as one baseline once lint, knip, dupes and format pass.

## Enable one rule per commit

1. Remove one temporary `"off"`, fix its findings and commit the config and fixes together.
2. Fix `shadcn/*` findings in the [design system](../adopt-jigo/SKILL.md#design-system) order, never with a local exception.
3. A rule that reports correct code is a gap in jigo: leave it off and open an issue or PR on mapringg/jigo with the code. For an owner ban, ask for a row in the owners table. Remove the `"off"` once a release fixes it.

## Review and squash

Open one PR with the baseline and every rule commit. List each rule left off with its mapringg/jigo issue or PR.
After it merges, run `pnpm create jigo` for the guardrails; it opens its own setup PR.
