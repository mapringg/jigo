---
name: adopt-jigo
description: Create, adopt, or configure a repository that uses jigo.
---

# Adopt jigo

Apply setup to a shared template, not each project made from it. Use the [upgrade-jigo](../upgrade-jigo/SKILL.md)
skill to move existing projects to a release tag. [docs/rules](https://github.com/mapringg/jigo/blob/main/docs/rules/index.md) explains each rule.

## Create or adopt a repo

Run `pnpm create jigo` outside a Git checkout to create a repository, or inside one to adopt it, with Node 26 and a
GitHub CLI account with admin access. Pick **app** for the monorepo template or **plain** for an empty repo. Rerun it
after an interruption; `--help` lists non-interactive options. It writes the CI workflow, Dependabot, the `AGENTS.md`
skill links, scripts, `.oxlintrc.json` layers and Ratchet hooks, and `pnpm exec jigo check` reports any drift.

Pin `jscpd`, `knip`, `oxfmt`, `oxlint` and `tsrs` to the release's `peerDependencies`. Pick **Update with rebase**
on the PR's **Update branch** button, require an independent approval where there is a reviewer, and have a person
merge Dependabot's jigo PRs. Put the root checks in the script from [check.md](references/check.md) and run it with
`origin/main` before pushing; no Git hook does.

## Agent guardrails

Codex reads `.codex/hooks.json` from the main checkout, even in a worktree, so keep the main checkout on a branch that
has the file. Trust the project once with `codex --trust`, then approve the hooks with `/hooks`.

`jigo rules` copies pstack's verification skills into the git-ignored `.claude/skills/`. For TLA+, Lean 4 or another
formal check, opt in to the formal ones in the root `package.json`:

```json
{ "jigo": { "formalVerification": true } }
```

The `ratchet` CI action runs the Ratchet version jigo pins: `ratchet lint --strict` on every run and
`ratchet check --ci` on pull requests. `--ci` reads only the `.ratchet/checks.yaml` tracked at the base, so commit it
to enforce jigo's rules in CI. Record existing guidance warnings once with `ratchet baseline`.
When CI runs `pnpm lint` and `pnpm test` on every PR, skip `lint-before-done` and `test-before-done` with
`jigo.skipChecks` in `package.json`, as [guardrails.md](https://github.com/mapringg/jigo/blob/main/docs/rules/guardrails.md) shows.
CI that runs the tests the change affects, such as `test:changed` with the full suite when shared code changes, is enough for `test-before-done`.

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

## Tests

Use the [testing](references/testing.md) recipes to add property tests to parsers, encoders and config merging,
mutation tests to money, authorization and data-integrity modules, or local Next.js navigation tests. Keep Playwright
out of CI workflows.

## Design system

Import components from `#/components/ui`, keep the theme in the app's one global CSS file, and use only its tokens.
Fix a `shadcn/no-restyle` finding in this order:

1. Use the component's existing variant or size that gives the look.
2. Move spacing around the component to margin on it or `gap` on its parent.
3. Add a variant or size in the component file and use it.

Add a token to the theme only when the design needs a value the scale lacks.

## Documentation

Put lasting constraints under Rules in the nearest `AGENTS.md`, since lint rejects code comments. If the project has
a verification skill, link it under Sources with one trigger for user-visible changes. Pin Agent Browser in projects
that capture web evidence and install its browser; install FFmpeg for recordings.
