import { NoteListSkeleton } from "@repo/shared/note-list-skeleton";
import { PageIntro } from "@repo/shared/page-intro";
import { createFileRoute } from "@tanstack/react-router";

import { NoteForm } from "#/components/interfaces/notes/note-form.tsx";
import { NoteList } from "#/components/interfaces/notes/note-list.tsx";
import { notesQueryOptions } from "#/data/notes/notes-query.ts";
import { t } from "#/lib/i18n.ts";

export const Route = createFileRoute("/_app/notes")({
  loader: async ({ context }) => context.queryClient.query({ ...notesQueryOptions(), staleTime: "static" }),
  pendingComponent: NoteListSkeleton,
  component: () => (
    <>
      <PageIntro title={t("notes.title")}>
        <NoteForm />
      </PageIntro>
      <NoteList />
    </>
  ),
});
