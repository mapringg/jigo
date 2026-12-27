# MCP tools

One MCP endpoint answers for many tools, so each resource's tools get their own file and test. An app without MCP tools needs none of this.

## Files

In `apps/api/src/tools/`:

- `<resource>.ts` defines the resource's tools: name, description, input and output. Each tool's function calls one service or repository function and fits in 10 lines, like a route's handler. So does every other function there, except one that itself defines or registers tools. Join tools made by helpers in a top-level array, not in a function.
- `<resource>.test.ts` tests them. Too long? Move some tools into a second resource.

The endpoint keeps its own route file and test, which cover sign-in, unknown tools and other protocol behavior.

Collect every resource's tools in `src/app.ts` and pass them to the endpoint. Nothing else imports a tools file.

## What counts as a tool

A tools file has at least one, in either form:

- a call to `server.registerTool`, or to a helper with a name like `defineTool` or `registerAppTool`
- an object with a `name` (or `kind`), a `description`, and an `input` or `inputSchema`; write `input: {}` for a tool that takes none

AI chat tools, such as `tool({ description, inputSchema, execute })`, are not MCP tools. Keep them, and tool definitions that chat and MCP share, in `lib/`.

## Testing

- Call each tool as a client does: send `tools/call` to the real endpoint, through the app, with a real token from a fixture.
- A fixture may set up data through a repository. It never hands the test a function that a route or tool runs.
- For each tool, check the answer, a refused input, and a caller without access.
- Fake only outside services, at the network.
