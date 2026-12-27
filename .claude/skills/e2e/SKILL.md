---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner and API tests with bun test, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool."
---

# E2E

There are two kinds of test and no unit tests. Choose by what can break:

- **API test**, beside its route or tools file, run with `jigo test`: edge cases of money, points, package sessions, dates and time slots, as tables of inputs and results. Call the real app, with a real database. An MCP tool is called as a client does, through the real endpoint with a real token: check the answer, a refused input, and a caller without access.
- **End-to-end test**, `apps/<app>/e2e/<flow>.test.ts`: the flow, calculations that run only on screen, and serious screen bugs, such as a second press sending twice. Run it locally, never in CI: `e2e:changed` before a pull request, `e2e` for every flow.

AI answers are tested by evals, not here: see `node_modules/@mapringg/jigo/testing/EVALS.md`.

## Safety

- Use the real code and database. Fake only outside services: in API tests with `fake()` from `@mapringg/jigo/fake`, in end-to-end tests in the launcher.
- Find where each write lands first, and refuse to run without proof that the store is safe.
- Each test owns its data: it creates records or takes seeded ones no other test uses.
- On live data, choose records at run time and compare the page with the API. Block paid and outgoing requests, and fail the test that sends one. Undo saves, even after a failure.
- `e2e:report` films every flow. Never commit or attach it, or any other recording or report that shows real data; with real customer data, it stays in the team. Keep `.e2e` out of Git and Docker. Set `video: "retain-on-failure"` only where all data is fake.

## Writing an end-to-end test

`bun x e2e guide writing-tests` prints the API. Where it differs, this skill wins. Start the app with the [verify](../verify/SKILL.md) launcher, through `launcherService` from `@mapringg/jigo/e2e/launcher`. Tag every test for `changedAreas`; a changed path that no area lists runs every flow.

- Never skip or focus a test. Use no AI steps: a saved test never takes `agent`.
- After each save, check the screen without a reload, then read the saved record through the API.
- Write expected values out; never compute them with the app's code. Compare whole lists, without invisible characters.
- Expect a control to be visible before tapping it, so its absence fails an assertion.
- Wait for a state only the new answer can show; old rows stay while a search loads.
- Choose dates that work at any hour and on any weekday, and run a new test again at another time of day. A forced clock reaches the app only through `inheritEnv` in its command; check the date on the page.
- Set `workers` above 1 only when each worker has its own app and database.
- Redirect to the signed-in origin with `307`; `302` turns a `POST` into a `GET`.
- `SERVICE_START_FAILED` is the run, not the product.
- There is no feature map: the test describes the flow. Write what neither the test nor the code can say as a comment in the test, such as a control that does nothing on purpose, or an action that ends other people's sessions.

## Proof

A new test is done when it catches bugs, not when it passes. Plant bugs in the product code one at a time, and restore the code after each. Plant again after changing a test. For a save, include one that stores nothing and one that leaves the screen stale. For a read-only page, include a wrong value, a missing row and a wrong link. A bug is caught only when a named test fails an assertion, not when the run fails to start. List the bugs planted, caught and missed in the pull request.

## Explore

When a branch changes what users see, explore it before the pull request, unasked: commit, then run the app's `e2e:explore` script with `--changed-since origin/<base>`. A finding is a bug only when a normal test fails because of it.

- The explorer sends the screen to an AI provider: never run it on real customer data.
- It fills in and submits forms, sometimes twice, and request routing or blocking set up in a test does not apply to it. Fake outside services in the launcher, or the explorer reaches the real ones.
- On other live data, explore only where the launcher or service itself blocks payments, messages and writes to real accounts; name those limits in `context` too, and seed nothing. Otherwise skip it and say so.
- `EXPLORE_AGENT` picks `claude`, the default, or `opencode`, after `bun x e2e login opencode-console`. Claude uses its own login, but bills `ANTHROPIC_API_KEY` when that is set, so keep the app's secrets out of that shell.
- `EXPLORE_RUNNING=1` explores the launcher that is already up, and leaves it up. It must have been started with the config's own `up` flags, because those decide what is blocked. Normal tests need the launcher to themselves, and `down` cuts off every session, so stop it only when the last one has ended.
