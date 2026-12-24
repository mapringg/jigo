---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner and API integration tests, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow, a route or an MCP tool."
---

<!-- ratchet: advice -->

# E2E

Apps have two kinds of test: end-to-end tests that drive the real app, and integration tests that call the real API with a real database. There are no unit tests. [AI evals](references/evals.md) are not tests. Read the [verify](../verify/SKILL.md) skill first.

## Standard

`jigo check` holds every repo to this:

- A test is `apps/<app>/e2e/<flow>.test.ts`, at most 200 lines, or `routes.test.ts` beside an API area's `routes.ts`, at most 300. [MCP tools](references/mcp-tools.md) have `tools.ts` and `tools.test.ts`. No other file registers one; a `*.fixture.ts` may only call `test.extend`.
- Too long? Split the flow in two, or move some routes or tools into a second area; for OAuth, `oauth-<part>`. Never move cases into helpers.
- Each flow has one flow file, `verify-<name>/features/<app>/<flow>.md`, and one test of the same name.
- `## Pages` in a flow file lists its pages, one per line, as ``- `/patients/[id]` ``, or only `- None.` Each page is in one flow file: any flow that drives it. With one address, pages are the names in the `type Page` its `navigation.ts` exports.
- Use the real code and database. Fake only outside services, at the network: MSW, or `vi.spyOn(globalThis, "fetch")` in a fixture. An API test imports only types from `routes.ts`, `tools.ts`, `service.ts` or `db.ts`; a fixture may import code no route runs. Never skip or focus a test.

Choose the place by what can break:

- **API test:** edge cases of money, points, package sessions, dates and time slots, as tables of inputs and results.
- **End-to-end test:** the flow, calculations that run only on screen, and serious screen bugs, such as a second press sending twice.

## When

- Change a flow's, route's or tool's test in the same pull request as its code.
- From the repository root, run `pnpm <script>`: `e2e:changed` before a pull request, `e2e` for every flow, `e2e:report` for a human tester or release.
- End-to-end tests run locally only, never in CI.
- `e2e:report` films every flow into `apps/<app>/.e2e/report.html`. Keep its folder whole. Never commit or attach it; with real customer data, it stays in the team.

## Layout

- `e2e.config.ts`, the app's `e2e*` scripts and the root's: `jigo check` names every setting. Set `workers` above 1 only when each worker has its own app and database.
- `e2e/<name>.fixture.ts`: every helper, such as API reads.
- `e2e/areas.fixture.ts` passes its path list to `changedAreas` from `@mapringg/jigo/e2e/areas`. The service and door use `launcherService` and `serveDoor` from `@mapringg/jigo/e2e/launcher`. Tag every test. An unlisted path runs every flow. List the other apps' folders too, with the tags their lists use.

Copy the setup from an app that has it, with its knip patterns. For the first app, or to replace unit tests, read [first setup](references/first-setup.md). `pnpm exec e2e guide writing-tests` prints the API; where it differs, this skill wins. Ignore `.e2e` in git and Docker. Type-check `e2e/`, but keep it out of the API test run. App notes go in `verify-<name>/references/e2e.md`.

## Setup

- Start the app with the verify launcher, through `launcherService`. An app that needs no API or sign-in may build and serve itself in a fixture.
- Find where each write lands first, and refuse to run without proof that the store is safe.
- Each test owns its data: it creates its records or takes seeded ones no other test uses.
- On live data, choose records at run time and compare the page with the API. Block paid and outgoing requests, and fail the test that sends one. Undo saves, even after a failure.

## Writing an end-to-end test

- Read the flow file and code, then drive it once by hand.
- Locate by role and accessible name. For text without a role, use a CSS locator with `:visible`.
- Use no AI steps. A saved test never takes `agent`.
- After each save, check the screen without a reload, then read the saved record through the API.
- Write expected values out; never compute them with the app's code. Compare whole lists, without invisible characters.
- Expect a control to be visible before tapping it, so its absence fails an assertion.
- Wait for a state only the new answer can show; old rows stay while a search loads.
- Drive each layout that differs, with `browser.setViewport`.
- Choose dates that work at any hour and on any weekday.

## Proof

A new test is done when it catches bugs, not when it passes.

1. Plant bugs in the product code one at a time. For a save, include one that stores nothing and one that leaves the screen stale. For a read-only page, include a wrong value, a missing row and a wrong link.
2. A bug is caught only when a named test fails an assertion, not when the run fails to start.
3. Restore the code after each. Plant again after changing a test.
4. Run at another time of day. A forced clock reaches the app only through `inheritEnv` in its command; check the date on the page.
5. List the bugs planted, caught and missed in the pull request.

## Explore

When a branch changes what users see, explore it before the pull request, without being asked: commit, then run the app's `e2e:explore` script with `--changed-since origin/<base>`. Check each finding before you act on it; it is a bug only when a normal test fails because of it. The explorer submits forms: on live data, explore only where payments, messages and writes are blocked. Read [explore](references/explore.md) first; it also covers debugging a failed test.

## Traps

- Redirect to the signed-in origin with `307`; `302` turns a `POST` into a `GET`.
- `SERVICE_START_FAILED` is the run, not the product. Launchers take ports with `reservePorts` from `@mapringg/jigo/e2e/ports`, so checkouts can start at the same time.
