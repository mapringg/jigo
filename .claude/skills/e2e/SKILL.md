---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner for all that an app calls, API tests with `bun run test` for the rest, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool. Also use when asked to explore, such as \"run e2e explore on the notes page\"."
---

# E2E

There are no unit tests. Choose by who calls the route:

- **An app calls it:** end-to-end test, `apps/<app>/e2e/<route>/<what>.test.ts`, and no API test, also for money and dates. Use `home` for the first page and `shared` for no single page.
- **No app calls it**, such as LINE messages, background jobs, MCP and health: API test, beside its route or tools file, with a real database.
- **It protects a person's data**, such as another customer's records or access without a session: API test in `apps/<api>/src/routes/privacy.test.ts`, also for a route that an app calls.

Before a pull request, run `bun run e2e` once from the root, if the root has that script. From `apps/<app>`, `bun x e2e guide writing-tests` prints the API. Take `test` from `@mapringg/jigo/e2e/browser`. It gives each test:

- `allowWrites("POST /api/notes")`: any write that the page sends and you don't name is stopped and fails the test. Not checked: what the test sends itself, where a server's redirect leads, and what a shared worker or a closing page sends.
- `answerApi("GET /api/notes", (request, pass) => pass())`: makes a read of the own API fail or wait. The browser sends `sec-fetch-site` with its own reads, the web server only if it copies the headers of the page.

## Rules

- Fake only outside services: with `fake()` from `@mapringg/jigo/fake` in API tests, in the launcher otherwise.
- Use made-up data only, also when you explore, and never contact another computer. `bun run test` checks the addresses in `jigo.json`. Check any other address yourself.
- Each test owns its data, and works at any hour and on any weekday. Never wait for a fixed time.
- Write expected values out. Never compute them with the app's code or ask our own API for them.
- A test is done when it catches a bug. Plant bugs in the product code one at a time, see a named assertion fail, and restore the code. List them in the pull request.

## Explore

Do this when asked, and before a pull request that changes what users see. Use the app as the `verify` skill says, and try to break the goal. Repeat each fault from a fresh start, report its steps, and turn it into a test that fails because of it.
