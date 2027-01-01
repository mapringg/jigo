import { expect } from "vitest";

import { test } from "#/lib/app.fixture.ts";
import { noteListSchema, noteSchema } from "#/schemas/notes.ts";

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
