---
name: adopt-jigo
description: Create, adopt, or configure a repository that uses jigo.
---

# Adopt jigo

For projects created from a shared template, apply this setup to the template so new projects inherit it. Use the
[upgrade-jigo](../upgrade-jigo/SKILL.md) skill to bring existing projects to the same release tag.
[docs/rules](../../../docs/rules/index.md) explains every jigo rule; [off.md](../../../docs/rules/off.md) lists
the built-in rules that stay off and why.

## Create or adopt a repo

Run `pnpm create jigo` outside a Git checkout to create a repository, or inside one to adopt it. Use Node 26 and
a signed-in GitHub CLI account with admin access. Pick **app** for the monorepo template or **plain** for an empty
repo. Rerun it after an interruption; `--help` lists non-interactive options.

The command sets squash-only merging, writes or syncs `ci.yml` to the [CI contract](#ci-contract), Dependabot, `AGENTS.md` skill links and,
when the root has a `package.json`, the jigo package, scripts, `.oxlintrc.json` layers and Ratchet hooks. It makes
the CI check it reports required where branch protection is available; otherwise wait for it to pass before merging.
Pin `jscpd`, `knip`, `oxfmt`, `oxlint` and `tsrs` to the exact versions in the release's `peerDependencies`; the
command keeps versions a repo already has. Run the project's own checks in the same CI job.

Pick **Update with rebase** on the PR's **Update branch** button, and require an independent approval on projects
with a reviewer. A person merges Dependabot's jigo PRs.

## Agent guardrails

`jigo rules` in `prepare` writes the Ratchet rules to the git-ignored `.ratchet/checks.yaml`, which agents never
load, and the hooks refresh it and delete the old `.claude/rules/jigo-*.md` copies. In a repo that commits its own
`.ratchet/checks.yaml`, jigo appends its rules after the repo's. Codex reads `.codex/hooks.json` from the main
checkout, even in a worktree, so keep the main checkout on a branch that has the file. `jigo rules` also copies pstack's verification and formal verification skills into the
git-ignored `.claude/skills/` and links them for Codex and Antigravity; a repo's own skill of the same name wins. Trust the project once with `codex --trust`, then approve the
hooks with `/hooks`. Never run `ratchet sync` in these repos; it adds a second set of hooks.

## Checks

Run `pnpm lint`, which type-checks through jigo's Oxlint config, from the repo root, with `pnpm format:check`,
`pnpm knip`, `pnpm dupes` and the tests.

## Wiring

Extend the shared `tsconfig.json` in each app and package.

```json
{
  "extends": "@mapringg/jigo/tsconfig.json",
  "include": ["src", "*.config.ts"]
}
```

A React app types CSS variables in a `.d.ts` file with ``declare module "react" { interface CSSProperties { [key: `--${string}`]: string | number } }``.

Each app's and package's `package.json` maps `#/` to its own `src`. Import with the file's extension, as `#/lib/env.ts`.

```json
{ "imports": { "#/*": "./src/*" } }
```

A package that compiles to `dist` also maps the compiled files, and its build tsconfig sets `"noEmit": false` and `"rewriteRelativeImportExtensions": true`. Run it with `node --conditions=compiled`.

```json
{
  "imports": {
    "#/*.ts": { "types": "./src/*.ts", "compiled": "./dist/*.js", "default": "./src/*.ts" },
    "#/*": "./src/*"
  }
}
```

Put the same root commands in `.github/check.sh`, testing only the packages that differ from the base branch it is
given, or everything without one. Each lane runs in parallel and prints its log when it ends, so a failure never mixes with another lane's output.

```bash
#!/usr/bin/env bash
set -euo pipefail

base=${1:-}
logs=$(mktemp -d)
trap 'rm -rf "$logs"' EXIT
names=() pids=()

lane() {
  local name=$1
  shift
  ("$@") > "$logs/$name" 2>&1 &
  names+=("$name") pids+=($!)
}

checks() {
  pnpm format:check
  pnpm lint
  pnpm knip
  pnpm dupes
}

tests() {
  if [ -n "$base" ]; then pnpm --filter "...[$base]" --if-present test; else pnpm test; fi
}

lane Checks checks
lane Tests tests

failed=0
for i in "${!pids[@]}"; do
  result=passed
  wait "${pids[$i]}" || { result=failed failed=1; }
  echo "::group::${names[$i]} $result"
  cat "$logs/${names[$i]}"
  echo "::endgroup::"
done
exit "$failed"
```

Run `.github/check.sh origin/main` locally before pushing; no Git hook does.

## CI contract

Every repo has one `.github/workflows/ci.yml` named `CI` whose `check` job is named `Check`. `jigo check` and `jigo pr`
fail when it drifts, and `pnpm create jigo` brings an existing workflow back. Four shared actions do the common steps;
pin each to a release SHA.

| Action  | Use                                                                                                                                                                                             |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr`    | Checks the PR title, body, docs and CI contract. Never skip it on an `edited` event.                                                                                                            |
| `setup` | Installs Node and pnpm from `mise.toml`, then the dependencies. Set `mise-cache: "false"` on a self-hosted runner, `cache: "true"` to keep the pnpm store, and `filter` to install one package. |
| `leaks` | Scans tracked files with gitleaks. For a long job, use `mode: start` after the checkout and `mode: wait` last, with `if: ${{ !cancelled() }}`.                                                  |
| `reuse` | Outputs `passed: true` when only the PR's text changed and its commit already passed. Needs `checks: read`.                                                                                     |

```yaml
name: CI

on:
  pull_request:
    types: [opened, synchronize, reopened, edited, ready_for_review, closed]
  push:
    branches: [main]

permissions:
  contents: read
  checks: read

concurrency:
  group: ci-${{ github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || github.ref }}
  cancel-in-progress: true

jobs:
  check:
    name: Check
    if: github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.event.action != 'closed')
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha>
        with:
          fetch-depth: 0
      - uses: mapringg/jigo/.github/actions/leaks@<sha>
      - uses: mapringg/jigo/.github/actions/pr@<sha>
      - uses: mapringg/jigo/.github/actions/reuse@<sha>
        id: reuse
      - if: steps.reuse.outputs.passed != 'true'
        uses: mapringg/jigo/.github/actions/setup@<sha>
      - if: steps.reuse.outputs.passed != 'true'
        run: .github/check.sh ${GITHUB_BASE_REF:+"origin/$GITHUB_BASE_REF"}
```

Without `ready_for_review`, marking a PR ready starts no run, and GitHub counts the skipped required check as passed. Put
the cancelling `concurrency` at the workflow level: a job that its own `if:` skips never joins a job-level group, so only
a workflow-level group lets the `closed` event cancel a run still going when its PR merges or closes.

With a `deploy` job, keep the workflow-level group to PRs, so every branch push gets its own run, and give each job its
own group. `deploy` uses `cancel-in-progress: false`, so a newer push queues behind a rollout instead of killing it.
Key the `check` group by PR number too: after a merge, a PR's `github.ref` is the base branch, so with a bare `github.ref`
editing the merged PR cancels the base branch's check and its deploy.

```yaml
concurrency:
  group: ${{ github.event.pull_request.number && format('ci-pr-{0}', github.event.pull_request.number) || format('ci-run-{0}', github.run_id) }}
  cancel-in-progress: true

jobs:
  check:
    concurrency:
      group: ci-check-${{ github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || github.ref }}
      cancel-in-progress: true
  deploy:
    concurrency:
      group: ci-deploy-${{ github.ref }}
      cancel-in-progress: false
```

`pnpm create jigo` renames `.github/pr-check.sh` to `.github/check.sh` and deletes a separate PR workflow that only runs
jigo. Fold one with other steps into the `check` job yourself. To move off `.githooks/pre-push`, move the file to
`.github/check.sh`, point CI at it and remove `git config core.hooksPath .githooks` from `prepare`. Then run
`git config --local --unset core.hooksPath` once in each existing clone.

## Property and mutation tests

Both are optional. Lint already rejects snapshots, sleeps, module mocks and call-count-only tests.

For parsers, encoders and config merging, add `fast-check` and `@fast-check/vitest` to the package and write
round-trip or differential properties with `test.prop`, which jigo's lint treats as a test block. Fix the seed in a
fixture that `vitest.config.ts` lists in `setupFiles`, so CI reruns the same cases.

```ts
import { fc, test } from "@fast-check/vitest";
import { expect } from "vitest";

import { decode, encode } from "#/pack.ts";

test.prop([fc.string()])("decode reverses encode", (text) => {
  expect.hasAssertions();
  expect(decode(encode(text))).toBe(text);
});
```

```ts
import { fc } from "@fast-check/vitest";

fc.configureGlobal({ seed: 42, numRuns: 200 });
```

For money, authorization and data-integrity modules, add `@stryker-mutator/core` and
`@stryker-mutator/vitest-runner`, list only those modules in `mutate`, and git-ignore `reports/` and `.stryker-tmp/`.

```js
export default {
  testRunner: "vitest",
  mutate: ["src/pack.ts"],
  incremental: true,
  thresholds: { high: 90, low: 80, break: 80 },
  reporters: ["clear-text", "progress"],
};
```

Run `pnpm --filter <package> exec stryker run` in a workflow on pushes to main or on a schedule, not in PR CI,
and cache `reports/stryker-incremental.json` between runs.

## Design system

jigo runs [@shadcn/lint](https://github.com/shadcn-ui/lint) on every UI app. Import components from
`#/components/ui`, keep the theme in the app's one global CSS file, and use only its tokens.
Keep the rules as shipped: no `settings.shadcn`, rule options, or overrides for `shadcn/*` rules.

Fix a `shadcn/no-restyle` finding in this order:

1. Use the component's existing variant or size that gives the look.
2. Move spacing around the component to margin on it or `gap` on its parent.
3. Add a variant or size in the component file and use it.

Fix other findings with the replacement the message names, or the nearest theme token. Add a token to the
theme only when the design needs a value the scale lacks.

## Documentation

Run `pnpm exec jigo check` to check the README and `AGENTS.md` layout as the PR action does. It also fails on
[CI contract](#ci-contract) drift, `ratchet lint` errors and when always-loaded agent instructions, such as `AGENTS.md`, `CLAUDE.md` and Claude rules,
pass 3000 tokens. Raise the limit with the action's `instruction-tokens` input, and `JIGO_INSTRUCTION_TOKENS` locally.
Put lasting constraints under Rules in the nearest `AGENTS.md`, since lint rejects code comments.
A scoped `AGENTS.md` may hold only its title and the block Next.js generates.

If the project has a verification skill, link it under Sources with one trigger for user-visible changes.
Pin Agent Browser in projects that capture web evidence and install its browser; install FFmpeg for recordings.

## Move from Standard

jigo was called Standard (`@mapringg/standard`, `create-mapringg-repo`). Run `pnpm create jigo` in the checkout to
migrate.
