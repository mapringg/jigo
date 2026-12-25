# Explore and debug

## Explore

- A finding is a lead, never proof. Read the code and check it. When a normal test fails because of it, fix the bug and keep that test.
- Say in the pull request what you explored, which findings were bugs, and which you dismissed and why.
- The explorer fills in and submits forms, sometimes twice, and request routing or blocking set up in a test does not apply to it. Fake outside services in the launcher, or the explorer reaches the real ones. Never explore real customer data, because the explorer sends what is on the screen to an AI provider. On other live data, explore only where the launcher or service itself blocks payments, messages and writes to real accounts; name those limits in `context` too. Otherwise skip it and say so.
- Never commit or attach a recording, video or report that shows real data.
- For a larger change, such as a redesign or a release, run a [bug bash](bug-bash.md).

## Setup

`agents: explorers({ context, personas })` in `e2e.config.ts`, from `@mapringg/jigo/e2e/explorers`:

- `EXPLORE_AGENT` picks who explores: `claude`, the default, or `opencode`, for OpenCode Go, which needs `OPENCODE_API_KEY`; if the shell lacks it, run the command through `mise x --`.
- Claude uses its own login, but bills `ANTHROPIC_API_KEY` when that is set, so keep the app's secrets out of that shell.
- `context` explains the app and its words, and says what not to report.
- Personas are optional: a name and a text each, run with `--agent <name>`.
- `EXPLORE_RUNNING=1` explores the launcher that is already up, and leaves it up. It must have been started with the config's own `up` flags, because those decide what is blocked; the launcher's `status` reports them as `up`, a list such as `["up", "--built"]`.

Install `@e2e-dev/acp` and `@agentclientprotocol/claude-agent-acp` for Claude, `ai` and `@ai-sdk/openai-compatible` for OpenCode, once, in the workspace root. No code imports them, so have knip ignore the ones it reports.

`@e2e-dev/acp` adds a 326 MB binary and changes how packages resolve `@opentelemetry/api`. In `pnpm-workspace.yaml`, ignore the optional `@anthropic-ai/claude-agent-sdk-*` and override `"@anthropic-ai/sdk>@opentelemetry/api": "-"`.

## Debug a failed test

Stop at the first step that explains the failure:

1. Read the test's `trace.md` under `.e2e/results/`: its steps, the app log and the screen.
2. Run that test alone with `--headed` to watch it.
3. Add `--step` to stop before each step. Without a terminal, `pnpm exec e2e run --step next` goes on and `--step stop` ends it.

Set `video: "retain-on-failure"` only where all data is fake.
