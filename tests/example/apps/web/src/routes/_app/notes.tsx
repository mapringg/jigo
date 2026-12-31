import { NoteListSkeleton } from "@repo/shared/note-list-skeleton";
import { createFileRoute } from "@tanstack/react-router";

import { NotesPage } from "#/components/interfaces/notes/notes-page.tsx";
import { notesQueryOptions } from "#/data/notes/notes-query.ts";
import { t } from "#/lib/i18n.ts";
import { pageHead } from "#/lib/page-head.ts";
import { startReads } from "#/lib/reads.ts";

export const Route = createFileRoute("/_app/notes")({
  loader: ({ context }) => startReads(context.queryClient, notesQueryOptions()),
  head: pageHead(t("notes.title")),
  pendingComponent: NoteListSkeleton,
  component: NotesPage,
});
