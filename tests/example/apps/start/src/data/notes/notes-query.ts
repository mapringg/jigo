import { queryOptions } from "@tanstack/react-query";

import { notesKeys } from "#/data/notes/keys.ts";
import { client, read } from "#/lib/api/client.ts";

export function notesQueryOptions() {
  return queryOptions({
    queryKey: notesKeys.list(),
    queryFn: async ({ signal }) => read(client.api.notes.$get({}, { init: { signal } })),
  });
}
