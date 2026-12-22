---
name: e2e
description: "Shared rules for end-to-end tests with the e2e runner: layout, commands, what to assert, safe data, planted bugs and explore. Use when adding, changing or running a flow's test, or before a pull request that changes a user flow."
---

<!-- ratchet: advice -->

# E2E

An end-to-end test repeats one flow of the real app with exact steps and exact checks. Read the [verify](../verify/SKILL.md) skill first: it owns the launcher and the rules for proof. App facts go in `verify-<app>/references/e2e.md`, linked from that skill.

## When

- Add or update a flow's test in the same pull request that changes the flow.
- From the repository root, run `pnpm <script>`: `e2e:changed` before a pull request, `e2e` for every flow.
- Tests run locally only. Add no workflow and nothing under `.github/`.

## Layout

Each app with tests owns one set, with the same names in every repo:

- `e2e.config.ts`: one target, `retries: 0`, `workers: 1`, `cache: "off"`, the list and HTML reporters.
- `e2e/<flow>.test.ts`: one flow, tagged with its area.
- `e2e/<name>.fixture.ts`: every helper, such as the launcher service, the redirect to the signed-in origin and API reads.
- `e2e/areas.fixture.ts`: the folder-to-tag map behind `e2e:changed`. A path it does not name runs every flow. Name the other apps' folders too, and reuse a tag their maps already give this app.

The app's `e2e` script is `E2E_TELEMETRY_DISABLED=1 e2e run`; `e2e:changed` adds `--changed-since origin/<base>`. With several apps, the root scripts are `pnpm -r --workspace-concurrency=1 --if-present <script>`.

Copy the setup from an app that has it: config, scripts, imports, dev dependencies and knip patterns. For the first app, install `e2e`, `@e2e-dev/web` and `@e2e-dev/html-reporter` and write the files from the [docs](https://e2e.com/docs/llms.txt). Never run `e2e init`: it writes another layout and its own `e2e` skill. `pnpm exec e2e guide writing-tests` prints the API; where its advice differs, this skill wins. Ignore `.e2e` in git and Docker, and keep `e2e/` type-checked but out of the unit test run.

## Setup

- Start the app with the verify launcher, as an `e2e` service: refuse unless `status` is `down`, run `up`, always run `down`. An app that needs no API or sign-in builds and serves itself from a fixture instead; write down what that leaves unproven.
- Find where each write lands before writing a test. Refuse to run without proof that the store is safe to write to.
- Each test owns its data: it creates its records or takes seeded ones no other test uses.
- On live data, choose records at run time and compare the page with the API. Block paid and outgoing requests, and fail the test that sends one. Undo saves even after a failure. Reports are customer data: never commit or attach them.

## Writing a test

- Read the flow's feature file and code, then drive it once by hand.
- Locate by role and accessible name. For text without a role, use a CSS locator with `:visible`.
- No test may need an AI account: keep `agent.act` out, and never let `agent.assert` decide an important result.
- After each save, check the screen without a reload, then read the saved record through the API.
- Write expected values out in full; never compute them with the app's own code. Compare whole lists, after removing invisible characters.
- Expect a control to be visible before tapping it, so a missing one fails an assertion.
- Wait for a state only the new answer can show: old rows stay visible while a search loads.
- Drive each layout that differs, with `browser.setViewport`.
- Choose dates that work at any hour and on any weekday.

## Proof

A test is done when it catches bugs, not when it passes.

1. Plant bugs in the product code one at a time. Where the flow saves, include a save that stores nothing and a screen not refreshed after a save. On a read-only page, use a wrong value, a missing row, a wrong link and hidden content.
2. A bug is caught only when a named test fails an assertion, never when the run fails to start.
3. Restore the code after each. After changing a test, plant its bugs again.
4. Run at another time of day, since repeats within minutes hide clock problems. A forced clock reaches the app only through `inheritEnv` in its command; check the shifted date on the page.
5. Report every miss in the pull request.

## Explore

The root script `e2e:explore`, given a goal, is optional and gives leads, never proof. In one app, five full runs raised 13 leads and none was real; reading code and then driving the app found two real bugs. Do that first.

Each person picks an agent with the local variable `EXPLORE_AGENT`; Claude Code is the default. Use OpenCode Go only on fake data, always with the `go/` model prefix.

## Retiring unit tests

Delete a unit test only when an end-to-end or integration test catches the same planted bug and the unit test covers no further case. Use a separate pull request.

## Traps

- Redirect to the signed-in origin with `307`; `302` turns a `POST` into a `GET`.
- `SERVICE_START_FAILED` is the run, not the product, and often a port clash. Run one checkout at a time, or give the launcher and browser their own shared network.
- A run across midnight can fail on data seeded for the day before.
- `@e2e-dev/acp`, for Claude explore, adds a 326 MB binary and an `@opentelemetry/api` that changes how other packages resolve. In `pnpm-workspace.yaml`, ignore the optional `@anthropic-ai/claude-agent-sdk-*` and override `"@anthropic-ai/sdk>@opentelemetry/api": "-"`. Set `CLAUDE_CODE_EXECUTABLE` to `claude`.
- Draft pull requests may skip CI. Run the repo's checks yourself.
