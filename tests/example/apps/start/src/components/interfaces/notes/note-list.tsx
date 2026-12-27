import { NoteList as NoteCards } from "@repo/shared/note-list";
import { useSuspenseQuery } from "@tanstack/react-query";

import { notesQueryOptions } from "#/data/notes/notes-query.ts";
import { formatDateTime } from "#/lib/format.ts";
import { t } from "#/lib/i18n.ts";

export function NoteList() {
  const { data } = useSuspenseQuery(notesQueryOptions());
  const notes = data.items.map(({ id, title, createdAt }) => ({
    id,
    title,
    added: <time className="block">{t("notes.createdAt", { time: formatDateTime(createdAt) })}</time>,
  }));
  return <NoteCards notes={notes} emptyLabel={t("notes.empty")} />;
}
