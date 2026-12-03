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

The command sets squash-only merging, makes `Check` required, writes CI with a gitleaks scan, Dependabot,
`AGENTS.md` skill links, the jigo package, pins, scripts, `.oxlintrc.json` layers and Ratchet hooks.
Require an independent approval yourself on projects with a reviewer.

A repository that does not run Oxlint checks PRs with this step in its `Check` job, on `pull_request` events of
type `opened`, `synchronize`, `reopened` and `edited`. Use a jigo release tag that includes the action.

```yaml
- uses: mapringg/jigo/.github/actions/check-pr@vX.Y.Z
```

## Agent guardrails

`jigo rules` in `prepare` copies the Ratchet blocks into the git-ignored `.claude/rules/jigo-*.md`, and the hooks
restore them when they are missing. Codex reads `.codex/hooks.json` from the main checkout, even in a worktree, so
keep the main checkout on a branch that has the file. Trust the project once with `codex --trust`, then approve the
hooks with `/hooks`. Never run `ratchet sync` in these repos; it adds a second set of hooks.

## Scripts

The command adds any missing scripts:

```json
{
  "prepare": "git config core.hooksPath .githooks && jigo rules",
  "lint": "oxlint",
  "format": "oxfmt -c node_modules/@mapringg/jigo/typescript/oxfmt.json",
  "format:check": "oxfmt -c node_modules/@mapringg/jigo/typescript/oxfmt.json --check",
  "knip": "knip -c node_modules/@mapringg/jigo/typescript/knip.json && knip -c node_modules/@mapringg/jigo/typescript/knip.json --production",
  "dupes": "jscpd -c node_modules/@mapringg/jigo/typescript/jscpd.json ."
}
```

`pnpm lint` includes type checking. Run it from the repo root, with `format:check`, `knip`, `dupes` and the tests.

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

Use the same root commands in `.githooks/pre-push`, comparing affected packages with `develop` or else `main`.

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

## Documentation

Lint checks the README and `AGENTS.md` layout; `pnpm exec jigo check` runs the same checks before CI does.
Put lasting constraints under Rules in the nearest `AGENTS.md`, since lint rejects code comments.
In a repo with Vitest, add this bullet under the root Rules. Lint requires it.

```markdown
- Run `pnpm --filter <app> exec vitest run --since-last-run` after each change and `pnpm test` at the end.
```

If the project has a verification skill, link it under Sources with one trigger for user-visible changes.
Pin Agent Browser in projects that capture web evidence, and install FFmpeg for recordings.

## Move from Standard

jigo was called Standard (`@mapringg/standard`, `create-mapringg-repo`). Run `pnpm create jigo` in the checkout to
migrate; the old commands are now `jigo <command>`.
