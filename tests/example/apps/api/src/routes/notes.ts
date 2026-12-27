import { factory } from "#/factory.ts";
import { createNote, listNotes } from "#/repositories/notes.ts";
import { createNoteSchema, noteListSchema, noteSchema } from "#/schemas/notes.ts";

export const notesRoutes = factory
  .createApp()
  .get(
    "/",
    factory.defineHandler({ response: noteListSchema })(async (c) => listNotes(c.var.auth.user.id)),
  )
  .post(
    "/",
    factory
      .defineHandler({ json: createNoteSchema, response: noteSchema })(async (c, { json }) =>
        createNote(c.var.auth.user.id, json),
      )
      .respondWith((c, note) => c.json(note, 201)),
  );
