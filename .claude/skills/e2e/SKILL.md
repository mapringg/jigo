---
name: e2e
description: "The test standard for every app: end-to-end tests with the e2e runner and API integration tests, nothing else. Use when adding, changing or running any test, or before a pull request that changes a flow or a route."
---

<!-- ratchet: advice -->

# E2E

Apps have two kinds of test: end-to-end tests that drive the real app, and integration tests that call the real API with a real database. There are no unit tests and no exceptions. Read the [verify](../verify/SKILL.md) skill first, for the launcher, flow files and proof.

## Standard

- A test file is either `e2e/<flow>.test.ts` in an app or `routes.test.ts` in an API area's folder. No other file holds tests.
- Each flow file in `verify-<app>/features/` has exactly one end-to-end file of the same name, and each end-to-end file has a flow file. `index.md` and step files are not flows.
- Every page in the code is listed in exactly one flow file.
- Every API folder with routes has exactly one `routes.test.ts`.
- Never mock our own code or database. Never skip or focus a test.
- Keep tests few and compact; each file has a line limit.

Choose the place by what can break:

- **API test:** edge cases of money, points, package sessions, dates and time slots, as tables of inputs and results.
- **End-to-end test:** the flow, calculations that run only on screen, and serious screen bugs, such as a second press sending twice.

## When

- Change a flow's or route's test in the same pull request as its code.
- From the repository root, run `pnpm <script>`: `e2e:changed` before a pull request, `e2e` for every flow.
- End-to-end tests run locally only, with no workflow.

## Layout

Every repo uses the same names:

- `e2e.config.ts`: one target, `retries: 0`, `workers: 1`, `cache: "off"`, the list and HTML reporters.
- `e2e/<name>.fixture.ts`: every helper, such as the launcher service and API reads.
- `e2e/areas.fixture.ts`: the map from folder to test tag behind `e2e:changed`. Tag every test. A path it does not name runs every flow. Name the other apps' folders too, and reuse the tag their maps give this app.

The app's `e2e` script is `E2E_TELEMETRY_DISABLED=1 e2e run`; `e2e:changed` adds `--changed-since origin/<base>`. With several apps, the root scripts are `pnpm -r --workspace-concurrency=1 --if-present <script>`.

Copy the setup from an app that has it, with its imports, dependencies and knip patterns. For the first app, install `e2e`, `@e2e-dev/web` and `@e2e-dev/html-reporter` and write the files from the [docs](https://e2e.com/docs/llms.txt). Never run `e2e init`, which writes its own layout and `e2e` skill. `pnpm exec e2e guide writing-tests` prints the API; where it differs, this skill wins. Ignore `.e2e` in git and Docker. Type-check `e2e/`, but keep it out of the API test run. App notes go in `verify-<app>/references/e2e.md`, linked from that skill.

## Setup

- Start the app with the verify launcher, as an `e2e` service: refuse unless `status` is `down`, run `up`, always run `down`. An app that needs no API or sign-in may build and serve itself in a fixture.
- Find where each write lands first, and refuse to run without proof that the store is safe.
- Each test owns its data: it creates its records or takes seeded ones no other test uses.
- On live data, choose records at run time and compare the page with the API. Block paid and outgoing requests, and fail the test that sends one. Undo saves, even after a failure. Never commit or attach reports: they hold customer data.

## Writing an end-to-end test

- Read the flow file and code, then drive it once by hand.
- Locate by role and accessible name. For text without a role, use a CSS locator with `:visible`.
- Need no AI account: keep `agent.act` out, and never let `agent.assert` decide an important result.
- After each save, check the screen without a reload, then read the saved record through the API.
- Write expected values out; never compute them with the app's code. Compare whole lists, without invisible characters.
- Expect a control to be visible before tapping it, so its absence fails an assertion.
- Wait for a state only the new answer can show; old rows stay visible while a search loads.
- Drive each layout that differs, with `browser.setViewport`.
- Choose dates that work at any hour and on any weekday. A run across midnight can still fail.

## Proof

A new test is done when it catches bugs, not when it passes.

1. Plant bugs in the product code one at a time. For a save, include one that stores nothing and one that leaves the screen stale. For a read-only page, include a wrong value, a missing row and a wrong link.
2. A bug is caught only when a named test fails an assertion, not when the run fails to start.
3. Restore the code after each. Plant again after changing a test.
4. Run at another time of day. A forced clock reaches the app only through `inheritEnv` in its command; check the date on the page.
5. List the bugs planted, caught and missed in the pull request.

## Explore

The optional root script `e2e:explore`, given a goal, finds leads, never proof. Read the code and drive the app first; that finds more. Each person picks an agent with the local variable `EXPLORE_AGENT`; Claude Code is the default. Use OpenCode Go only on fake data, always with the `go/` model prefix.

## Switching a repo

In one go, move the edge cases that matter into API tests, cover the missing flows, then delete every unit test.

## Traps

- Redirect to the signed-in origin with `307`; `302` turns a `POST` into a `GET`.
- `SERVICE_START_FAILED` is the run, not the product, and often a port clash. Run one checkout at a time, or give each run its own network.
- `@e2e-dev/acp`, for Claude explore, adds a 326 MB binary and changes how packages resolve `@opentelemetry/api`. In `pnpm-workspace.yaml`, ignore the optional `@anthropic-ai/claude-agent-sdk-*` and override `"@anthropic-ai/sdk>@opentelemetry/api": "-"`. Set `CLAUDE_CODE_EXECUTABLE` to `claude`.
