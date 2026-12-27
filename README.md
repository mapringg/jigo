# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that never see your real settings.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`, and extend `@mapringg/jigo/tsconfig.json`. In the API's `tsconfig.json`, set `"types": ["bun-types", "bun-types/vitest"]`.
2. Add the scripts `"check": "jigo check"` and `"test": "jigo test"`.
3. Write the settings your tests need in `test-settings.json`, such as `{ "DATABASE_URL": "postgres://127.0.0.1:5432/test" }`. `jigo test` uses only these, never your shell or a `.env` file, and does not start without this file. Run every jigo command from the root of the project. Every address must be on this machine, and a database name must contain "test", because a tunnel to production also looks local.
   Answer calls to outside services with `fake("GET https://api.test/users/:id", (request, { id }) => Response.json({ id }))` from `@mapringg/jigo/fake`. A call without a fake fails the run.
   Limits: the fake sees only `fetch`, not `Bun.fetch`, `node:http`, a database client, a worker, another program, or a redirect from a local server. A test can still read a `.env` file on purpose, and a Bun program that it starts with its own `env` can load one. A bare `bun test` in a subfolder also loads the `.env` file there, because Bun reads `bunfig.toml` only from the current folder.
4. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`, at the root and in `apps/api`. It stops a bare `bun test`, which would use your real settings.

## GitHub

`.github/workflows/ci.yml` calls `mapringg/jigo/.github/workflows/check.yml@<commit of the release>` for pull requests and pushes. A company with its own runner adds `with: { runner: <its label> }`.

`.github/workflows/audit.yml` holds only this, because Dependabot has no security updates for Bun:

```yaml
name: Audit
on:
  schedule:
    - cron: "0 1 * * *"
permissions:
  contents: read
jobs:
  audit:
    uses: mapringg/jigo/.github/workflows/audit.yml@<commit of the release>
```

A company with its own runner adds `with: { runner: <its label> }` here too. `jigo check` refuses a schedule in a workflow that deploys.

`.github/dependabot.yml` lists `package-ecosystem: bun` and `package-ecosystem: github-actions`, both for `directory: /`.

## Repair and upgrade

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts).

One release of jigo fits one exact version of Bun, so raise both together, run `jigo fix`, and repair what is left.

## Evals

An eval asks an AI feature real questions and costs money, so it starts only with `--spend`, which never belongs in a script or a workflow. Check the answers in `node_modules/.evals/`, then approve them with `--approve <results file>`. The options are in [testing/evals.d.ts](testing/evals.d.ts).
