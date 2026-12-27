# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that never see your real settings.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`, and extend `@mapringg/jigo/tsconfig.json`. In the API's `tsconfig.json`, set `"types": ["bun-types", "bun-types/vitest"]`.
2. Add the scripts `"check": "jigo check"` and `"test": "jigo test"`.
3. Write the settings your tests need in `test-settings.json`, such as `{ "DATABASE_URL": "postgres://127.0.0.1:5432/test" }`. `jigo test` uses only these, never your shell or a `.env` file, and every address must be on this machine. Write each database as one address in its own setting; a separate host, port or database name, and a database in a file, are refused.
   It also closes the network, because on Bun a client, a worker or a child process can get past every fake. Do not remove this: it keeps tests away from production.
   Limits: a socket file outside `/run` and `/tmp` can still be opened. A database name must contain "test", because a tunnel to production also looks like a local address, but Redis has no names to check. A test that writes another database name in its own code can still open it on the same port. A `preload` outside `[test]` in `bunfig.toml` runs before `jigo test` closes anything. `jigo test` does not work inside another sandbox.
   On a Mac the network is not closed, and `jigo test` says so: CI runs the same tests on Linux with the network closed. Clean settings and the fake still hold there, and Bun loads no `.env` file by itself. But a test can still read one on purpose with `process.loadEnvFile()`, and a Bun program can load one if a test starts it with its own `env` and without `BUN_OPTIONS`.
   On Linux, if `jigo test` cannot confirm that the network and the `.env` files are closed off, it does not start.
4. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`, at the root and in `apps/api`. It stops a bare `bun test`, which would use your real settings.

## GitHub

`.github/workflows/ci.yml` calls `mapringg/jigo/.github/workflows/check.yml@<commit of the release>` for pull requests and pushes.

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

`jigo check` refuses a schedule in a workflow that deploys.

`.github/dependabot.yml` lists `package-ecosystem: bun` and `package-ecosystem: github-actions`, both for `directory: /`.

## Repair

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts).
