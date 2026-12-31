import { testClient } from "hono/testing";
import { expect } from "vitest";

import { app } from "#/app.ts";
import { test, tokenOf } from "#/lib/app.fixture.ts";
import { errorSchema } from "#/lib/errors.ts";
import { noteListSchema, noteSchema } from "#/schemas/notes.ts";

const client = testClient(app);

test("creates a note and lists it", async ({ signIn }) => {
  expect.hasAssertions();
  const ada = await signIn("ada-create");
  const created = await ada.api.notes.$post({ json: { title: "Groceries" } });
  expect(created.status).toBe(201);
  const note = noteSchema.parse(await created.json());
  const listResponse = await ada.api.notes.$get();
  const listed = noteListSchema.parse(await listResponse.json());
  expect(listed).toStrictEqual({ items: [note] });
});

test("rejects an empty title", async ({ signIn }) => {
  expect.hasAssertions();
  const ada = await signIn("ada-invalid");
  const response = await ada.api.notes.$post({ json: { title: " " } });
  expect(response.status).toBe(400);
  const { error } = errorSchema.parse(await response.json());
  expect([error.code, error.issues?.map((issue) => issue.path)]).toStrictEqual(["invalid_request", ["title"]]);
});

test("refuses a body that is not sent as JSON instead of reading it as empty", async () => {
  expect.hasAssertions();
  const headers = {
    "content-type": "text/plain",
    authorization: `Bearer ${await tokenOf("ada-text")}`,
  };
  const response = await client.api.notes.$post({ json: { title: "Groceries" } }, { init: { headers } });
  const { error } = errorSchema.parse(await response.json());
  expect([response.status, error.code, error.issues]).toStrictEqual([400, "invalid_request", undefined]);
});

test("refuses requests without a session", async () => {
  expect.hasAssertions();
  const response = await client.api.notes.$get();
  expect(response.status).toBe(401);
  expect(errorSchema.parse(await response.json()).error.code).toBe("unauthenticated");
});

test("hides another user's notes", async ({ signIn }) => {
  expect.hasAssertions();
  const [ada, bob] = await Promise.all([signIn("ada-owner"), signIn("bob-other")]);
  await ada.api.notes.$post({ json: { title: "Private" } });
  const response = await bob.api.notes.$get();
  expect(noteListSchema.parse(await response.json())).toStrictEqual({
    items: [],
  });
});

test("refuses a body that is too large, also when nobody is signed in", async () => {
  expect.hasAssertions();
  const response = await client.api.notes.$post({
    json: { title: "a".repeat(1024 * 1024) },
  });
  const { error } = errorSchema.parse(await response.json());
  expect([response.status, error.code]).toStrictEqual([413, "too_large"]);
});

test("answers a plain 500 when an answer does not match its schema, and only the log names the field", async ({ signIn, clock, recordErrors }) => {
  expect.hasAssertions();
  const ada = await signIn("ada-wrong-answer");
  const logged = recordErrors();
  clock("+010000-01-01T00:00:00Z");
  const response = await ada.api.notes.$post({
    json: { title: "Year 10000" },
  });
  const error = {
    code: "internal",
    message: "Something went wrong.",
    requestId: response.headers.get("x-request-id"),
  };
  expect([response.status, await response.json()]).toStrictEqual([500, { error }]);
  expect(logged).toStrictEqual([expect.stringMatching(/^\{.*"issues":\[\{"path":"createdAt",.*"time":"[^"]+"\}$/u)]);
});
