---
name: adopt-jigo
description: Create, adopt, or configure a repository that uses jigo.
---

# Adopt jigo

For projects created from a shared template, apply this setup to the template so new projects inherit it. Use the
[upgrade-jigo](../upgrade-jigo/SKILL.md) skill to bring existing projects to the same release tag.

## Layers

jigo has four layers. The creator picks them from the repository:

- **core**, in every repo: the PR check, Ratchet guardrails, branch naming, the push guard, evidence upload,
  agent skills and the `AGENTS.md` conventions.
- **typescript**, when the root has a `package.json`: Oxlint's built-in rules, the general jigo rules, Oxfmt,
  Knip, jscpd and the shared `tsconfig.json`.
- **web**, when a `package.json` depends on React or Next: the React, Next, jsx-a11y and shadcn rules and the
  jigo UI rules.
- **api**, when a `package.json` depends on Hono: the jigo handler rule and the server-side bans.

[docs/rules](../../../docs/rules/README.md) explains every jigo rule; [off.md](../../../docs/rules/off.md) lists
the built-in rules that stay off and why.

## Create or adopt a repo

Run the command outside a Git checkout to create a repository, or inside a checkout to adopt it. Use Node 26 and
a signed-in GitHub CLI account with admin access. When creating, select **app** for the monorepo template or
**plain** for an empty repo.

```sh
pnpm create jigo
```

New repos default to private and start with `Initial commit`. The command runs applicable local checks, pushes the
baseline, and waits for the GitHub check. Template production deploys start in manual mode. Existing repos retain
their history and checks. The command opens or reuses a setup PR when files need changes and reports its CI result.
Rerun the command after an interruption. Use `--help` for non-interactive options.

## Shared PR workflow

Open one pull request per change from the latest target branch. Start the title with a capitalised verb and fit it
within 80 characters including the squash suffix ` (#<number>)`. Write the body with the [pr](../pr/SKILL.md) skill,
gather proof with the [capture](../capture/SKILL.md) skill, and squash-merge after `Check` passes.
In GitHub's merge settings, enable only squash merging and set the default message to **Pull request title** so the
squash commit gets the PR title and an empty body.
Turn on **Always suggest updating pull request branches** and pick **Update with rebase** on the PR's
**Update branch** button, so branches catch up by rebasing, never by merging the default branch in.
Require an independent approval on projects with a reviewer. Make `Check` required where branch protection is available.

To check PRs in a repository that does not run Oxlint, add this step to its `Check` job.
Run the job on `pull_request` events of type `opened`, `synchronize`, `reopened`, and `edited`.

```yaml
- uses: mapringg/jigo/.github/actions/check-pr@vX.Y.Z
```

Replace `vX.Y.Z` with a jigo release that includes the action. Link both skills from jigo's main branch in the
repository's `AGENTS.md`. Run the project's own checks in the same job.

The creator keeps this job in `.github/workflows/ci.yml` under the workflow name `CI`, adds a gitleaks scan right
after checkout that reads only tracked files (`git archive HEAD`), so leftovers on a self-hosted runner are
not scanned, and writes a `.gitignore` when the repository has none.

## Updates

Each merge to jigo's main publishes a release to npm. The creator adds a `mapringg-jigo` group to
`.github/dependabot.yml` and sets every entry to run weekly with a one-day cooldown, matching pnpm's
minimum release age, so every repo checks on the same schedule.
In pnpm repos that install jigo, the creator also lists `@mapringg/jigo` under
`minimumReleaseAgeExclude` in `pnpm-workspace.yaml`, so setting up a repo right after a release passes CI.
Dependabot then opens one PR per release for the package and the check-pr action.
The `jigo-updates.yml` workflow merges that PR after the repo's check workflow passes on it. A failing
check leaves the PR open for review.

## Agent guardrails

jigo ships [Ratchet](https://github.com/itsthecsguy/ratchet) rule blocks that stop agents from merging PRs,
force-pushing (except `--force-with-lease` to a named branch of their own), pushing to main, master or develop
(including a bare `git push` from those branches), merging the default branch into a PR branch, naming a branch other than `<owner>/<kebab-case summary>`, or
turning Ratchet off. In repos whose root `package.json` has `lint` and `test` scripts, they also require `pnpm lint`
and `pnpm test` after the last code change. When jigo is installed, the creator appends `jigo rules` to
`prepare` and commits hooks to `.claude/settings.json` and `.codex/hooks.json`. On every install, `jigo rules`
downloads the pinned Ratchet binary, checks its SHA-256, and copies the blocks into the git-ignored
`.claude/rules/jigo-*.md`. The hooks run `jigo ratchet` from the checkout, or from the main checkout in a
fresh worktree, which restores missing or outdated blocks on every hook, so a skipped `prepare` heals itself. Without
Ratchet the hooks allow everything and say once that the guardrails are off. Codex reads `.codex/hooks.json` from the
main checkout, even in a worktree, so keep the main checkout on a branch that has the file. Trust the project once
with `codex --trust`, then approve the hooks with `/hooks`. Never run `ratchet sync` in these repos; it adds a second
set of hooks.

## Install

```json
{
  "devDependencies": {
    "@mapringg/jigo": "<version>",
    "jscpd": "<version>",
    "knip": "<version>",
    "oxfmt": "<version>",
    "oxlint": "<version>",
    "tsrs": "<version>"
  },
  "scripts": {
    "prepare": "git config core.hooksPath .githooks && jigo rules",
    "lint": "oxlint",
    "format": "oxfmt -c node_modules/@mapringg/jigo/typescript/oxfmt.json",
    "format:check": "oxfmt -c node_modules/@mapringg/jigo/typescript/oxfmt.json --check",
    "knip": "knip -c node_modules/@mapringg/jigo/typescript/knip.json && knip -c node_modules/@mapringg/jigo/typescript/knip.json --production",
    "dupes": "jscpd -c node_modules/@mapringg/jigo/typescript/jscpd.json ."
  }
}
```

The creator adds the package, the pins and any missing scripts. Use the latest release. Pin `jscpd`, `knip`, `oxfmt`, `oxlint` and `tsrs` to the exact versions in that tag's `peerDependencies`.

## Wiring

Extend the jigo layers the repo uses in the root `.oxlintrc.json`; drop `web` or `api` when it has no such app.

```json
{
  "extends": [
    "./node_modules/@mapringg/jigo/typescript/oxlint.json",
    "./node_modules/@mapringg/jigo/web/oxlint.json",
    "./node_modules/@mapringg/jigo/api/oxlint.json"
  ]
}
```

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

Use the same root commands in `.githooks/pre-push`. This example compares affected packages with `develop` when it
exists and `main` otherwise.

```sh
#!/bin/sh
set -e
base=origin/develop
git rev-parse --verify --quiet "$base" >/dev/null || base=origin/main
pnpm format:check
pnpm lint
pnpm knip
pnpm dupes
pnpm --filter "...[$base]" --if-present test
```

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

## Repository documentation

Use one root README with the project title, a one-sentence overview, and a Quick start section.
Each prose paragraph and bullet may have up to 100 visible characters.

Use scoped AGENTS.md files starting with the title AGENTS.md.
Write flat, single-line bullets under Rules and optional Sources.
Put a verification command under Rules with its trigger.
In a repo with Vitest, add this bullet under the root Rules. Lint requires it.

```markdown
- Run `pnpm --filter <app> exec vitest run --since-last-run` after each change and `pnpm test` at the end.
```

Link to a skill under Sources when an agent needs a longer procedure.
Keep shared skill links at the root. Local Sources apply only to their directory.

Write no comments. Lint rejects every code comment except a shebang, including disable directives, and
docs allow only generated `<!-- BEGIN:name -->` and `<!-- END:name -->` markers. Put lasting constraints
under Rules in the nearest `AGENTS.md`.

Run `pnpm exec jigo check` from the repo root to check the layout before updating CI.
The shared PR action runs the same checks.

## Agent skills

Keep skill links and their triggers under `## Sources` in the root `AGENTS.md` so they are available in a fresh checkout.

```markdown
## Sources

- Use [PR writing](node_modules/@mapringg/jigo/.claude/skills/pr/SKILL.md) when writing a pull request.
- Follow [Capture](node_modules/@mapringg/jigo/.claude/skills/capture/SKILL.md) when preparing pull request evidence.
```

Lint requires the installed links and rejects local copies of the two skills. For repositories without the package installed,
link to both skills on jigo's main branch.
If the project has a verification skill, link it in the same section with one trigger for user-visible changes.
Pin Agent Browser in projects that capture web evidence. Install its browser, and install FFmpeg for recordings.

## CI

Run `pnpm lint` from the repository root. It includes type checking. Run `pnpm format:check`, `pnpm knip`, `pnpm dupes` and the
repository's tests separately.

Run lint on `pull_request` events with the settings below. The `edited` event reruns the check after a title or body
edit.

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, edited]
```

Make the CI check required on the PR target branch to block merging when a check fails.

The [PR check](../../../core/pr.mjs) checks the title, template sections, and populated Before and After evidence.
A PR that changes UI files needs a screenshot or video under both Before and After.
A reviewer checks whether the evidence demonstrates the change.

## Move from Standard

jigo was called Standard, published as `@mapringg/standard` and `create-mapringg-repo`. Run `pnpm create jigo` in
the checkout to swap the package, config paths, `standard/*` rule names, hooks, Dependabot group and check action.
The old `standard-*`, `check-pr`, `upload-evidence` and `create-mapringg-repo` commands are gone; use `jigo <command>`.
