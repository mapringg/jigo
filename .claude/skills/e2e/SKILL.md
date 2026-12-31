---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner and API tests with `bun run test`, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool. Also use when asked to explore, such as \"run e2e explore on the notes page\"."
---

# E2E

There are no unit tests. Choose by what can break:

- **API test**, beside its route or tools file, run with `bun run test`: edge cases of money, points, dates and time slots. Call the real app with a real database, and an MCP tool through its real endpoint.
- **End-to-end test**, `apps/<app>/e2e/<route>/<what>.test.ts`: flows and serious screen bugs, such as a second press sending twice. Use `home` for the first page and `shared` for no single page. From `apps/<app>`, run the files you changed, such as `bun run e2e e2e/notes/create.test.ts`. Before a pull request, run `bun run e2e` once from the root, if the root has that script.

From `apps/<app>`, `bun x e2e guide writing-tests` prints the API. Where `bun run app` starts the app, start it through `launcherService`, and in a browser redirect to the origin the flow needs with `serveDoor`. Both are in `@mapringg/jigo/e2e/launcher`.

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
