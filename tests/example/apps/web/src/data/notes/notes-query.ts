import { queryOptions } from "@tanstack/react-query";

import { notesKeys } from "#/data/notes/keys.ts";
import { read } from "#/lib/api-client.ts";
import { client } from "#/lib/api/client.ts";

export function notesQueryOptions() {
  return queryOptions({
    queryKey: notesKeys.list(),
    queryFn: async ({ signal }) => read(client.api.notes.$get({}, { init: { signal } })),
  });
}
