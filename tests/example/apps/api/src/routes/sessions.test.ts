import { testClient } from "hono/testing";
import { expect, test } from "vitest";

import { app } from "#/app.ts";

test("refuses a person without a session", async () => {
  expect.hasAssertions();
  const response = await testClient(app).api.sessions.current.$get();
  expect(response.status).toBe(401);
});
