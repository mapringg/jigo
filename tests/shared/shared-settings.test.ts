import { expect, test } from "vitest";

import { run } from "./run-shared.ts";

test("the shared start check refuses a change from another website, and leaves /api and own doors to their door", async () => {
  expect.hasAssertions();
  const { result } = await run(`
    import { refuseOtherSites } from "#/lib/start-guards.ts";
    const { server } = refuseOtherSites({ haveOwnDoor: ["/mcp", "/oauth/*", "/hooks/*/in", "/a b", "/100%25", "/a%2561"] }).options;
    const ask = async (path, headers, method = "POST", handlerType = "router") => {
      const request = new Request("http://inner:3000" + path, { method, headers: { host: "shop.test", ...headers } });
      const answer = await server({ request, pathname: new URL(request.url).pathname, handlerType, next: () => "passed" });
      return answer === "passed" ? answer : answer.status;
    };
    const other = { "sec-fetch-site": "cross-site", origin: "https://evil.test" };
    console.log("RESULT " + JSON.stringify([
      await ask("/signin", { "sec-fetch-site": "same-origin" }),
      await ask("/signin", { origin: "https://shop.test" }),
      await ask("/signin", { origin: "https://shop.test", "x-forwarded-host": "evil.test, www.shop.test" }),
      await ask("/signin", { origin: "https://www.shop.test", "x-forwarded-host": "evil.test, www.shop.test" }),
      await ask("/signin", { origin: "https://www.shop.test", "x-forwarded-host": "www.shop.test, node.test" }),
      await ask("/signin", { "sec-fetch-site": "same-site" }),
      await ask("/signin", other),
      await ask("/signin", {}),
      await ask("/apiary", other),
      await ask("/notes", other, "GET"),
      await ask("/_serverFn/1", other, "GET", "serverFn"),
      await ask("/_serverFn/1", { "sec-fetch-site": "same-origin" }, "GET", "serverFn"),
      await ask("/api/notes", other),
      await ask("/mcp", {}),
      await ask("/oauth/token", {}),
      await ask("/mcp/other", {}),
      await ask("/mcp/", other),
      await ask("/", other),
      await ask("/a%20b", other),
      await ask("/hooks/7/in", other),
      await ask("/hooks//in", other),
      await ask("/hooks/7/edit", other),
      await ask("/mcp//", other),
      await ask("/MCP", other),
      await ask("/api//notes", other),
      await ask("/100%25", other),
      await ask("/aa", other),
      await ask("/a%61", other),
    ]));`);
  expect(result).toStrictEqual([
    "passed",
    "passed",
    403,
    "passed",
    "passed",
    403,
    403,
    403,
    403,
    "passed",
    403,
    "passed",
    "passed",
    "passed",
    "passed",
    403,
    "passed",
    403,
    "passed",
    "passed",
    403,
    403,
    "passed",
    403,
    403,
    "passed",
    403,
    403,
  ]);
});

test("the shared adapter tells the browser only what a page needs of a failed request, and the ID that the log has", async () => {
  expect.hasAssertions();
  const { result } = await run(`
    import { RequestError } from "#/lib/request-error.ts";
    import { hideErrorDetails } from "#/lib/start-guards.ts";
    const sent = (error) => hideErrorDetails.toSerializable(error);
    const shown = (error) => {
      const { name, message, stack, cause, ...others } = hideErrorDetails.fromSerializable(JSON.parse(JSON.stringify(sent(error))));
      return { name, message, ...others };
    };
    const failure = () => new Error("connect 10.0.0.7:5432 failed", { cause: "secret" });
    const refusal = () => new RequestError({ status: 502, code: "upstream_error", mayRepeat: true, answer: "none", reason: "secret", details: { secret: 1 }, requestId: "secret" });
    console.log("RESULT " + JSON.stringify({
      tests: [failure(), refusal(), { message: "a" }].map((value) => hideErrorDetails.test(value)),
      sent: [failure(), refusal()].map(sent),
      shown: [failure(), Object.assign(failure(), { digest: "3f2a-91c" }), Object.assign(refusal(), { digest: "3f2a-91c" })].map(shown),
      refused: ["connect 10.0.0.7:5432 failed", "", "a".repeat(65), 7, { a: 1 }].map((digest) => "digest" in sent(Object.assign(failure(), { digest }))),
    }));`);
  const plain = {
    name: "Error",
    message: "The server failed. Its log says why.",
  };
  const request = {
    status: 502,
    code: "upstream_error",
    mayRepeat: true,
    answer: "none",
  };
  expect(result).toStrictEqual({
    tests: [true, true, false],
    sent: [{ request: null }, { request }],
    shown: [
      plain,
      { ...plain, digest: "3f2a-91c" },
      {
        name: "RequestError",
        message: "The API refused the request",
        isSafeToLog: true,
        ...request,
        digest: "3f2a-91c",
      },
    ],
    refused: [false, false, false, false, false],
  });
});
