import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateNote } from "api/schemas/notes";

import { notesKeys } from "#/data/notes/keys.ts";
import { read } from "#/lib/api-client.ts";
import { client } from "#/lib/api/client.ts";

export function useNoteCreateMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: notesKeys.create(),
    mutationFn: async (input: CreateNote) => read(client.api.notes.$post({ json: input })),
    onSuccess: async () => queryClient.invalidateQueries({ queryKey: notesKeys.list() }),
  });
}
