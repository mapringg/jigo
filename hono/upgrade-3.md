# Move an API to jigo 3

jigo 3 wants Hono 5, every route in `factory.defineHandler`, and no OpenAPI. Do it in one pull request for each API. A project that cannot move yet stays on jigo 2.

## Steps

1. Upgrade to Hono 5 and pin it to one exact version. `defineHandler` is experimental, so a minor release may change it.
2. Change `onError`, as shown below, before any route.
3. Add the temporary check for removed fields. Skip it when no route will name `response`, because it sees no other route.
4. Move the routes. Then delete what only OpenAPI used, as listed below.
5. Run every API and end-to-end test. Decide about each field that the check names.
6. Delete the temporary check, then run `jigo check` and the lint.

Delete these when nothing else uses them:

- `lib/validate.ts` and `lib/openapi.ts`
- `/api/openapi.json` and the docs page, with their entries in `public-routes.ts` and their tests
- the packages `hono-openapi`, `@scalar/hono-api-reference` and `@standard-schema/spec`
- `errorSchema` in `lib/errors.ts`. Search for it yourself, because knip may not report it. Keep it if a test reads errors with it.

## A route, before and after

```ts
.post(
  "/:id/comments",
  describeRoute({ summary: "Add a comment", responses: { 201: jsonResponse("Comment", commentSchema) } }),
  v("param", noteIdSchema),
  v("json", newCommentSchema),
  async (c) => c.json(await addComment(c.req.valid("param").id, c.req.valid("json")), 201),
)
```

```ts
.post(
  "/:id/comments",
  factory
    .defineHandler({ param: noteIdSchema, json: newCommentSchema, response: commentSchema })(
      async (_c, { param, json }) => addComment(param.id, json),
    )
    .respondWith((c, comment) => c.json(comment, 201)),
)
```

| The route                | Write                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------- |
| answers `200` with data  | name `response` and return the value                                                   |
| answers another status   | add `.respondWith((c, value) => c.json(value, 201))`                                   |
| answers one of several   | make `response` a union, and send each status in its own `c.json` call, as shown below |
| answers an error         | `throw new ApiError("not_found")`                                                      |
| answers nothing          | leave out `response` and `return c.body(null, 204)`                                    |
| redirects                | leave out `response` and `return c.redirect(url, 302)`                                 |
| sends a file or a stream | leave out `response` and return `c.body(bytes, 200, headers)` or `streamSSE()`         |
| gets a finished response | leave out `response` and return `answerSignIn(c)`, as explained below                  |
| takes an upload          | `factory.defineHandler({ form })(bodyLimit({ maxSize }), async (c, { form }) =>`       |

For several statuses, the typed client knows which body belongs to which status only when each has its own call:

```ts
.respondWith((c, value) => (value.status === 200 ? c.json(value.body, 200) : c.json(value.body, 404)))
```

- **A function that returns a finished response** takes `c` or the request, and its name starts with `answer` or `stream`. This applies to every such function, such as a sign-in page, a proxy or an MCP server.
- **One handler for several routes:** write `factory.defineHandler(...)` in each route again. The lint refuses a shared `const handler = factory.defineHandler(...)`. Put the shared work in a function that each route calls.
- **Upload limits:** write `bodyLimit({ maxSize })` in the route itself, because the lint does not follow a shared `const limit = bodyLimit(...)`. The size may be a shared constant.
- Middleware before the handler runs before any input is read. So do the app's sign-in and CSRF checks.
- For a normal `200`, the typed client knows the data but not the exact status, so it no longer refuses a comparison such as `status === 404`. With `respondWith` it knows both.
- `response` costs little: a 5 MB list took about 5 ms longer. So there is no exception for large lists.

## Errors

A failed check throws an `HTTPException` with its own body. Turn it into the project's own error in `onError`, so clients see no change:

```ts
const pathPartSchema = z.union([z.string(), z.number(), z.object({ key: z.union([z.string(), z.number()]) })]);
const failedCheckSchema = z.object({
  issues: z.array(
    z.object({ issues: z.array(z.object({ path: z.array(pathPartSchema).default([]), message: z.string() })) }),
  ),
});
const failed = failedCheckSchema.safeParse(error.cause);
const issues = failed.data?.issues.flatMap((part) => part.issues);
```

- **Status 400:** send `issues` in the project's shape. When several parts fail, such as the path and the body, the client now gets the issues of all of them.
- **Status 500:** the answer did not match `response`. Log the paths and messages, and send the normal 500 without them.
- **Status 413:** `bodyLimit` throws it. Check that `onError` keeps it and does not send 500.
- An area with its own `onError`, such as OAuth, needs the same change. Otherwise Hono's own error body goes out.

**A message of its own for bad input** goes in the schema, and the client shows `issues[0].message`:

```ts
export const signInSchema = z.object({
  email: z.email("Enter a valid email address."),
  password: z.string().min(1, "Enter your password."),
});
```

If the client reads a different body today, change the client in the same pull request.

## The temporary check for removed fields

`describeRoute` never compared an answer with its schema. `response` does: a wrong schema becomes a 500, and a field that the schema does not list disappears without any error. Add this at the end of `factory.ts` while you move the routes. It turns every removed field into a failed request, and the log names the field.

```ts
const { defineHandler } = factory;

function removed(before: any, after: any, path = ""): string[] {
  if (before === null || typeof before !== "object" || typeof before.toJSON === "function") return [];
  return Object.entries(before).flatMap(([key, value]) => {
    const at = path === "" ? key : `${path}.${key}`;
    if (value === undefined) return [];
    return after?.[key] === undefined ? [at] : removed(value, after[key], at);
  });
}

function reporting(schema: any) {
  const { validate } = schema["~standard"];
  const check = async (value: unknown) => {
    const result = await validate(value);
    const lost = result.issues ? [] : removed(value, result.value);
    return lost.length === 0
      ? result
      : { issues: lost.map((path) => ({ path: [path], message: "response removes it" })) };
  };
  return { "~standard": { ...schema["~standard"], validate: check } };
}

factory.defineHandler = ((first: any, ...rest: any[]) =>
  (defineHandler as any)(first.response ? { ...first, response: reporting(first.response) } : first, ...rest)) as any;
```

For each field, either add it to the schema or remove it from the code on purpose. A field no test reads can still be used, so search the clients for it too. The lint fails until this code is gone, so it cannot stay in the project.

## Traps

- **A returned text goes out as HTML.** Name `response`, or answer with `c.text()`.
- **`c.status(201)` hides the status** from the typed client. Use `respondWith`.
- **A wrong name in `param` is not a type error.** `param: z.object({ noteId })` on `/:id` refuses every request, so test each route.
- **Middleware written inline** before the handler loses its types. Write it with `factory.defineMiddleware`.
- **Middleware cannot use `c.req.valid()`** any more, because it runs before the checks. Call the function from the handler instead, with `param.id`.
- **Shared helpers** such as `v()` in a workspace package must go too.
- **Dates:** a `z.date()` in `response` takes a `Date` and reaches the client as text. `z.iso.datetime()` needs text.
- **`setCookie` runs before `response` is checked.** Do lasting work only after the values it needs are certain.

## From Hono 4

- **Signed cookies** from Hono 4 no longer pass, because the name is now signed too. People who rely on one must sign in again, so choose the time.
- **`createMiddleware`** is deprecated and the lint refuses it. Use `factory.defineMiddleware`.
- **`c.req.json()`** is `unknown`. Name a `json` schema.
- **`c.req.query()`** values may be `undefined`. Name a `query` schema.
- **`c.json(undefined)`** throws. Return `null`, or answer `c.body(null, 204)`.
- **Adapters** such as `hono/bun` and `hono/vercel` moved to packages such as `@hono/bun`.

The rest is in Hono's own [migration guide](https://github.com/honojs/hono/blob/main/docs/MIGRATION.md).

## What jigo cannot see

- Whether a function named `answer...` really returns a `Response` and not data.
- A service that builds JSON by hand and returns a `Response`. The lint reads only the route itself.
- Whether text given to `c.body()` was made from unchecked data somewhere else.
- Whether a schema is right. Only a test that reads the answer shows that.
