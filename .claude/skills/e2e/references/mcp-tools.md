<!-- ratchet: advice -->

# MCP tools

One MCP endpoint answers for many tools, so tools get their own file and test in each API area. An app without MCP tools needs none of this.

## Files

In `apps/<api>/src/features/<area>/`:

- `tools.ts` defines the area's tools: name, description, input and output. Each tool's function calls one `service.ts` or `db.ts` function and fits in 10 lines, like a route's handler. So does every other function there, except one that itself defines or registers tools. Join tools made by helpers in a top-level array, not in a function.
- `tools.test.ts` tests them, at most 300 lines. Too long? Move some tools into a second area with its own two files.
- `tools.fixture.ts` or `tools.test-utils.ts` holds the test's helpers.

The endpoint keeps its own `routes.ts` and `routes.test.ts`, which cover sign-in, unknown tools and other protocol behavior. An area may have tools, routes or both.

Collect every area's tools in `src/app.ts` and pass them to the endpoint. The endpoint's `routes.ts` also works, with at most 10 imports. No other feature, and nothing in `lib/`, may import an area's `tools.ts`.

## What counts as a tool

`jigo check` needs at least one in `tools.ts`, in either form:

- a call to `server.registerTool`, or to a helper with a name like `defineTool` or `registerAppTool`
- an object with a `name` (or `kind`), a `description`, and an `input` or `inputSchema`; write `input: {}` for a tool that takes none

AI chat tools, such as `tool({ description, inputSchema, execute })`, are not MCP tools. Keep them, and tool definitions that chat and MCP share, in `lib/`.

## Testing

- Call each tool as a client does: send `tools/call` to the real endpoint, through the app, with a real token from a fixture.
- `tools.test.ts` may import types, but no values, from its own area's `routes.ts`, `tools.ts`, `service.ts` or `db.ts`, and types from another area's `db.ts`. A fixture may import their values to set up data or to run a job that no route or tool starts. It never hands the test a function that a route or tool runs; jigo cannot check that.
- For each tool, check the answer, a refused input, and a caller without access.
- Fake only outside services, at the network.
