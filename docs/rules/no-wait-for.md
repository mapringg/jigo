# jigo/no-wait-for

waitFor retries until a guess passes; findBy queries wait for the element itself.

## ❌ Bad

```tsx apps/web/src/features/notes/notes-list.test.tsx
import { render, screen, waitFor } from "@testing-library/react";
import { expect, test } from "vitest";

import { NotesList } from "#/features/notes/notes-list.tsx";

test("lists notes", async () => {
  render(<NotesList />);
  await waitFor(() => expect(screen.getByRole("list")).toBeVisible());
});
```

## ✅ Good

```tsx apps/web/src/features/notes/notes-list.test.tsx
import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { NotesList } from "#/features/notes/notes-list.tsx";

test("lists notes", async () => {
  render(<NotesList />);
  expect(await screen.findByRole("list")).toBeVisible();
});
```
