import { nowIso } from "#/lib/format.ts";
import { createId } from "#/lib/id.ts";
import type { CreateNote, Note } from "#/schemas/notes.ts";
import { notesTable } from "#/tables/notes.ts";

export async function listNotes(ownerId: string) {
  const rows = notesTable.all("SELECT * FROM notes WHERE owner_id = $ownerId ORDER BY rowid DESC", { ownerId });
  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
    })),
  };
}

export async function createNote(ownerId: string, input: CreateNote) {
  const note = {
    id: createId(),
    title: input.title,
    createdAt: nowIso(),
  } satisfies Note;
  notesTable.run("INSERT INTO notes VALUES ($id, $ownerId, $title, $createdAt)", { ...note, ownerId });
  return note;
}
