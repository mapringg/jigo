import { z } from "zod";

import { defineTable } from "#/lib/database.ts";

export const notesTable = defineTable(
  `CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL, created_at TEXT NOT NULL
  ) STRICT`,
  z.object({
    id: z.string(),
    owner_id: z.string(),
    title: z.string(),
    created_at: z.string(),
  }),
);
