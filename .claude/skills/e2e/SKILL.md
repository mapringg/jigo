---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner and API tests with `bun run test`, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool. Also use when asked to explore, such as \"run e2e explore on the notes page\"."
---

# E2E

There are no unit tests. Choose by what can break:

- **API test**, beside its route or tools file, run with `bun run test`: edge cases of money, points, dates and time slots. Call the real app with a real database, and an MCP tool through its real endpoint.
- **End-to-end test**, `apps/<app>/e2e/<route>/<what>.test.ts`: flows and serious screen bugs, such as a second press sending twice. Use `home` for the first page and `shared` for no single page. From `apps/<app>`, run the files you changed, such as `bun run e2e e2e/notes/create.test.ts`. Before a pull request, run `bun run e2e` once from the root.

In that folder, `bun x e2e guide writing-tests` prints the API. Start the app through `launcherService`, and redirect to its signed-in origin with `serveDoor`, both from `@mapringg/jigo/e2e/launcher`.

## Rules

- Fake only outside services: with `fake()` from `@mapringg/jigo/fake` in API tests, in the launcher otherwise.
- Refuse to run without proof that the store is safe to write to. Use live data only when the owner asks. Then block paid and outgoing requests, and undo every save.
- Never commit or attach a recording or report that shows real data. `e2e:report` films every flow.
- Each test owns its data, and works at any hour and on any weekday.
- After a save, check the screen without a reload, then read the record through the API.
- Write expected values out. Never compute them with the app's code.
- A test is done when it catches a bug. Plant bugs in the product code one at a time, see a named assertion fail, and restore the code. List them in the pull request.

## Explore

Do this when asked, and before a pull request that changes what users see. Start, drive and stop the app as the `verify` skill says, with made-up data unless the owner asks for live data. Use it as a person would. Try to break the goal, or what changed since the base branch. Report each fault with its steps and a screenshot, after repeating it from a fresh start. Turn each into a test that fails because of it.
