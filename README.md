# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that never see your real settings.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`, and extend `@mapringg/jigo/tsconfig.json`. In the API's `tsconfig.json`, set `"types": ["bun-types", "bun-types/vitest"]`.
2. Add the scripts `"check": "jigo check"` and `"test": "jigo test"`.
3. Write the settings your tests need in `test-settings.json`, such as `{ "DATABASE_URL": "postgres://127.0.0.1:5432/test" }`. `jigo test` uses only these, never your shell or a `.env` file, and every address must be on this machine.
   It also closes the network, because on Bun a client, a worker or a child process can get past every fake. Do not remove this: it keeps tests away from production.
4. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`.

## GitHub

`.github/workflows/ci.yml` calls the shared workflow, also once a day for `bun audit`, because Dependabot has no security updates for Bun:

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
  push:
    branches: [main]
  schedule:
    - cron: "0 1 * * *"
permissions:
  contents: read
jobs:
  check:
    uses: mapringg/jigo/.github/workflows/check.yml@<commit of the release>
```

A deploy job needs `if: github.event_name == 'push'`, or the daily run would deploy too. `.github/dependabot.yml` lists `package-ecosystem: bun` and `package-ecosystem: github-actions`, both for `directory: /`.

## Repair

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts).
