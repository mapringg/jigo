# jigo

One strict setup for Bun projects: every check on, one declared layout, and tests that never see your real settings.

## Use it in a project

1. Add `@mapringg/jigo` and `bun-types`, and extend `@mapringg/jigo/tsconfig.json`. In the API's `tsconfig.json`, set `"types": ["bun-types", "bun-types/vitest"]`.
2. Add the scripts `"check": "jigo check"` and `"test": "jigo test"`.
3. Write the settings your tests need in `test-settings.json`, such as `{ "DATABASE_URL": "postgres://127.0.0.1:5432/test" }`. `jigo test` uses only these, never your shell or a `.env` file, and does not start without this file. Run every jigo command from the root of the project. Every address must be on this machine, and a database name must contain "test", because a tunnel to production also looks local.
   Answer calls to outside services with `fake("GET https://api.test/users/:id", (request, { id }) => Response.json({ id }))` from `@mapringg/jigo/fake`. A call without a fake fails the run.
   Limits: the fake sees only `fetch`, not `Bun.fetch`, `node:http`, a database client, a worker, another program, or a redirect from a local server. A test can still read a `.env` file on purpose, and a Bun program that it starts with its own `env` can load one. A bare `bun test` in a subfolder also loads the `.env` file there, because Bun reads `bunfig.toml` only from the current folder.
4. Add `preload = ["@mapringg/jigo/sealed"]` under `[test]` in `bunfig.toml`, at the root and in the folder of each API. It stops a bare `bun test`, which would use your real settings.

## Apps

jigo knows an app by what it is built with, not by its name. The `dependencies` in `apps/<app>/package.json` name exactly one of these: `hono` for an API, `expo` for a mobile app, `astro` for a website, and `@tanstack/react-router` or `@tanstack/react-start` for a web app. Any of the other three may also name `hono`, for its client. A website also needs `@astrojs/check` and `typescript`, which check the types in its `.astro` files.

## Health checks

Every API answers these in `app.ts`, before `.use(authenticate)`, so they need no sign-in and look up no session. Test them in `routes/health.test.ts`, which needs no route file.

- `GET /health` says that the app runs. It answers 200 with `{"status":"ok"}` at once and checks nothing else, so a slow database never restarts the app.
- `GET /ready` is optional and says that the app can work. It checks what the app cannot work without, usually the database, and answers the same, or an empty 503. The check returns `false` when it fails: an error that it throws goes to the app's error handler, which usually answers 500.

```ts
.get("/health", factory.defineHandler(() => ({ status: "ok" })))
.get(
  "/ready",
  factory.defineHandler(async (c) =>
    (await databaseAnswers()) ? { status: "ok" } : c.body(null, 503),
  ),
)
```

## GitHub

`.github/workflows/ci.yml` calls `mapringg/jigo/.github/workflows/check.yml@<commit of the release>` for pull requests and pushes. A company with its own runner adds `with: { runner: <its label> }`.

`.github/workflows/audit.yml` holds only this. It looks for known security faults every Monday at 08:00 Thai time, because Dependabot has no security updates for Bun. Dependabot still sends its weekly version updates.

```yaml
name: Audit
on:
  schedule:
    - cron: "0 1 * * 1"
  workflow_dispatch:
permissions:
  contents: read
jobs:
  audit:
    uses: mapringg/jigo/.github/workflows/audit.yml@<commit of the release>
```

A company with its own runner adds `with: { runner: <its label> }` here too.

`.github/dependabot.yml` lists `package-ecosystem: bun` and `package-ecosystem: github-actions`, both for `directory: /`.

## Repair and upgrade

`jigo fix` repairs what a tool can repair. The layout is in [src/layout.ts](src/layout.ts).

One release of jigo fits one exact version of Bun, so raise both together, run `jigo fix`, and repair what is left.

## Evals

An eval asks an AI feature real questions and costs money, so it starts only with `--spend`. Check the answers in `node_modules/.evals/`, then approve them with `--approve <results file>`. The options are in [testing/evals.d.ts](testing/evals.d.ts).
