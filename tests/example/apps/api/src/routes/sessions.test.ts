import { testClient } from "hono/testing";
import { expect } from "vitest";

import { app } from "#/app.ts";
import { test } from "#/lib/app.fixture.ts";

test("refuses a person without a session", async () => {
  expect.hasAssertions();
  const response = await testClient(app).api.sessions.current.$get();
  expect(response.status).toBe(401);
});
