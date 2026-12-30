import { testClient } from "hono/testing";

import { app } from "#/app.ts";
import { test as base } from "#/lib/test.fixture.ts";

export async function tokenOf(name: string) {
  const response = await testClient(app).api.sessions.$post({
    json: { provider: "demo", name },
  });
  const { token } = await response.json();
  return token;
}

async function signIn(name: string) {
  const authorization = `Bearer ${await tokenOf(name)}`;
  return testClient(app, undefined, undefined, { headers: { authorization } });
}

export const test = base.extend<{ signIn: typeof signIn }>({
  signIn: async ({ clock: _set }, provide) => provide(signIn),
});
