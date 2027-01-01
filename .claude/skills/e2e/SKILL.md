---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner for all that an app calls, API tests with `bun run test` for the rest, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool. Also use when asked to explore, such as \"run e2e explore on the notes page\"."
---

# E2E

There are no unit tests. Choose by who calls the route:

- **An app calls it: end-to-end test**, `apps/<app>/e2e/<route>/<what>.test.ts`, and no API test, also for money, points, dates and time slots. Use `home` for the first page and `shared` for no single page. From `apps/<app>`, run the files you changed, such as `bun run e2e e2e/notes/create.test.ts`. Before a pull request, run `bun run e2e` once from the root, if the root has that script.
- **No app calls it**, such as LINE messages, background jobs, MCP and health: **API test**, beside its route or tools file, run with `bun run test`. Call the real app with a real database, and an MCP tool through its real endpoint.
- **It protects a person's data**, such as another customer's records, access without a session, whose session a cookie opens, or secrets in a log: API test in `apps/<api>/src/routes/privacy.test.ts`, one file for each API app, also for a route that an app calls.

From `apps/<app>`, `bun x e2e guide writing-tests` prints the API. Each `e2e.config.ts` is `export default e2eConfig({ engine })` from `@mapringg/jigo/e2e/config`, which starts the app with `bun run app`.

In a browser test, take these from `@mapringg/jigo/e2e/browser`:

- `test`. Name what the page may write at the start: `allowWrites("POST /api/notes", "DELETE /api/notes/:id")`. Any other write is stopped and fails the test. Add a name only when the flow means to send it.
- `answerOutside(browser, { outside: pattern, from: origin })`, when the page itself calls an outside service: the launcher's fake answers. No page leaves this computer: any other outside address fails the test. Keep fonts, pictures and scripts in the app.
- `answerApi("GET /api/notes", (request, pass) => pass())`, to make a read of the own API fail or wait, also one that the web server sends. It comes from `test`, like `allowWrites`. To change only the web server's reads, return `pass()` for a request with the header `sec-fetch-site`: the browser sends it, and a web server's own read has it only if the server copies all headers of the page.
- `waitUntilStill(browser)`, before you measure or press something that may still move. Never wait for a fixed time.

Find things as a person does, by role, label or text. Ask for the addresses of the running app with `launcherStatus(schema)` from `@mapringg/jigo/e2e/launcher`.

## Rules

- Fake only outside services: with `fake()` from `@mapringg/jigo/fake` in API tests, in the launcher otherwise.
- Use made-up data only, in tests and when you explore. Keep every store on this machine. `bun run test` checks the addresses in `test-settings.json`; check any other address yourself.
- In an API test, take `signIn`, `clock`, `stubEnv`, `recordErrors` and `recordLog` from the test: `test("...", async ({ signIn, clock }) => {})`. `lib/app.fixture.ts` adds what is special to the app to the `test` of `lib/test.fixture.ts`.
- Each test owns its data, and works at any hour and on any weekday.
- After a save, check the screen without a reload, then read the record through the API.
- Write expected values out. Never compute them with the app's code.
- A test is done when it catches a bug. Plant bugs in the product code one at a time, see a named assertion fail, and restore the code. List them in the pull request.

## Explore

Do this when asked, and before a pull request that changes what users see. Start, drive and stop the app as the `verify` skill says. Use it as a person would. Try to break the goal, or what changed since the base branch. Report each fault with its steps and a screenshot, after repeating it from a fresh start. Turn each into a test that fails because of it.
