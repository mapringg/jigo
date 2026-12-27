---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner and API tests with bun test, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool. Also use when asked to explore, such as \"run e2e explore on the notes page\"."
---

# E2E

There are two kinds of test and no unit tests. Choose by what can break:

- **API test**, beside its route or tools file, run with `jigo test`: edge cases of money, points, package sessions, dates and time slots, as tables of inputs and results. Call the real app, with a real database. An MCP tool is called as a client does, through the real endpoint with a real token: check the answer, a refused input, and a caller without access.
- **End-to-end test**, `apps/<app>/e2e/<flow>.test.ts`: the flow, calculations that run only on screen, and serious screen bugs, such as a second press sending twice. Run it locally, never in CI. While working, run the test files of the flows you changed by name, such as `bun run e2e e2e/notes.test.ts` in the app's folder; before a pull request, run the whole suite once.

AI answers are tested by evals, not here: see Evals in `node_modules/@mapringg/jigo/README.md`.

## Safety

- Use the real code and database. Fake only outside services: in API tests with `fake()` from `@mapringg/jigo/fake`, in end-to-end tests in the launcher.
- Find where each write lands first, and refuse to run without proof that the store is safe.
- Each test owns its data: it creates records or takes seeded ones no other test uses.
- On live data, choose records at run time and compare the page with the API. Block paid and outgoing requests, and fail the test that sends one. Undo saves, even after a failure.
- `e2e:report` films every flow. Never commit or attach it, or any other recording or report that shows real data; with real customer data, it stays in the team. Keep `.e2e` out of Git and Docker. Set `video: "retain-on-failure"` only where all data is fake.

## Writing an end-to-end test

`bun x e2e guide writing-tests` prints the API. Where it differs, this skill wins. Start the app with the [verify](../verify/SKILL.md) launcher, through `launcherService` from `@mapringg/jigo/e2e/launcher`.

- Never skip or focus a test. Use no AI steps: a saved test never takes `agent`.
- After each save, check the screen without a reload, then read the saved record through the API.
- Write expected values out; never compute them with the app's code. Compare whole lists, without invisible characters.
- Expect a control to be visible before tapping it, so its absence fails an assertion.
- Wait for a state only the new answer can show; old rows stay while a search loads.
- Choose dates that work at any hour and on any weekday, and run a new test again at another time of day. A forced clock reaches the app only through `inheritEnv` in its command; check the date on the page.
- Set `workers` above 1 only when each worker has its own app and database.
- Redirect to the signed-in origin with `307`; `302` turns a `POST` into a `GET`.
- `SERVICE_START_FAILED` is the run, not the product.
- There is no feature map: the test describes the flow. Say what the code cannot show in the name of the test or of a step, such as a control that does nothing on purpose, or an action that ends other people's sessions.

## Proof

A new test is done when it catches bugs, not when it passes. Plant bugs in the product code one at a time, and restore the code after each. Plant again after changing a test. For a save, include one that stores nothing and one that leaves the screen stale. For a read-only page, include a wrong value, a missing row and a wrong link. A bug is caught only when a named test fails an assertion, not when the run fails to start. List the bugs planted, caught and missed in the pull request.

## Explore

"Run e2e explore on <goal>" asks you to use the app yourself and look for faults. There is no command for it. Do it too, without being asked, before a pull request that changes what users see.

1. Read the repo's `verify-<app>` skill, then start the app with its launcher. The launcher uses made-up data and fakes or blocks every outside service. Never explore a real service or real data, recordings of real people included. If the launcher cannot keep them out, stop and say so.
2. Open the app in your own browser, as the [verify](../verify/SKILL.md) skill says.
3. Use it as a real person would, and try to break the goal. Without a goal, take the flows that changed since the base branch. Try empty, very long and odd input, a double press, Back and reload during a save, a second tab, a failed request, the keyboard alone and a phone screen.
4. Report each fault with its steps, what you expected, what happened and a screenshot. Say what you tried that held. Repeat a fault from a fresh start before you report it.
5. Turn each real fault into a saved test that fails because of it.
6. Close the browser and stop the launcher.
