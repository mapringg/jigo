import type { ActionResult, ActionState } from "@repo/shared/action";
import { Composer } from "@repo/shared/composer";
import type { Note } from "api/schemas/notes";
import { createNoteSchema } from "api/schemas/notes";

import { useNoteCreateMutation } from "#/data/notes/note-create-mutation.ts";
import { t } from "#/lib/i18n.ts";

export function NoteForm() {
  const { mutateAsync: createNote } = useNoteCreateMutation();

  async function save(_last: ActionState<Note>, form: FormData) {
    const input = createNoteSchema.safeParse(Object.fromEntries(form));
    if (!input.success) {
      const fieldErrors = { title: [t("notes.titleLength")] };
      return {
        ok: false,
        message: t("notes.invalid"),
        fieldErrors,
      } satisfies ActionResult<Note>;
    }
    try {
      return {
        ok: true,
        data: await createNote(input.data),
      } satisfies ActionResult<Note>;
    } catch {
      return {
        ok: false,
        message: t("notes.failed"),
      } satisfies ActionResult<Note>;
    }
  }

  return (
    <Composer
      action={save}
      name="title"
      label={t("notes.fieldTitle")}
      placeholder={t("notes.placeholder")}
      submitLabel={t("notes.create")}
    />
  );
}
