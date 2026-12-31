import { PageIntro } from "@repo/shared/page-intro";

import { NoteForm } from "#/components/interfaces/notes/note-form.tsx";
import { NoteList } from "#/components/interfaces/notes/note-list.tsx";
import { t } from "#/lib/i18n.ts";

export function NotesPage() {
  return (
    <>
      <PageIntro title={t("notes.title")}>
        <NoteForm />
      </PageIntro>
      <NoteList />
    </>
  );
}
