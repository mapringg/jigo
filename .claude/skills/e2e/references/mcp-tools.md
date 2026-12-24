<!-- ratchet: advice -->

# MCP tools

One MCP endpoint answers for many tools, so tools get their own file and test in each API area. An app without MCP tools needs none of this.

## Files

In `apps/<api>/src/features/<area>/`:

- `tools.ts` defines the area's tools: name, description, input and output. Each tool's function calls one `service.ts` or `db.ts` function and fits in 10 lines, like a route's handler.
- `tools.test.ts` tests them, at most 300 lines. Too long? Move some tools into a second area with its own two files.
- `tools.fixture.ts` or `tools.test-utils.ts` holds the test's helpers.

The endpoint keeps its own `routes.ts` and `routes.test.ts`, which cover sign-in, unknown tools and other protocol behavior. An area may have tools, routes or both.

## What counts as a tool

`jigo check` needs at least one in `tools.ts`, in either form:

- an object with a `name` (or `kind`) written out as text, a `description`, and an `input` or `inputSchema`, alone or passed to a helper such as `defineTool`
- a call to `server.registerTool(name, details, handler)`

AI chat tools, such as `tool({ description, inputSchema, execute })`, are not MCP tools. Keep them, and tool definitions that chat and MCP share, in `lib/`.

## Testing

- Call each tool as a client does: send `tools/call` to the real endpoint, through the app, with a real token from a fixture.
- `tools.test.ts` may import types, but no values, from any area's `tools.ts`, `service.ts` or `db.ts`. Do not pass their functions on through a helper either; jigo cannot see that.
- For each tool, check the answer, a refused input, and a caller without access.
- Fake only outside services, at the network.
