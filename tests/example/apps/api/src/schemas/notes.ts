import { z } from "zod";

export const noteSchema = z.object({
  id: z.string(),
  title: z.string(),
  createdAt: z.iso.datetime(),
});
export const noteListSchema = z.object({ items: z.array(noteSchema) });
export const createNoteSchema = z.object({
  title: z.string().trim().min(1).max(200),
});

export type Note = z.infer<typeof noteSchema>;
export type CreateNote = z.infer<typeof createNoteSchema>;
