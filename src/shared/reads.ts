import { noop, useSuspenseQuery } from "@tanstack/react-query";
import type {
  DefaultError,
  QueryClient,
  QueryKey,
  UseSuspenseQueryOptions,
} from "@tanstack/react-query";

type Read = { readonly queryKey: QueryKey };
type PagedRead = Parameters<QueryClient["infiniteQuery"]>[0];

const hasPages = (read: Read): read is PagedRead => "getNextPageParam" in read;

export function startReads(
  queryClient: QueryClient,
  ...reads: readonly Read[]
) {
  for (const read of reads) {
    const started = hasPages(read)
      ? queryClient.infiniteQuery(read)
      : queryClient.query(read);
    started.catch(noop);
  }
}

export function useRead<Answer, Shown, Key extends QueryKey>(
  options: UseSuspenseQueryOptions<Answer, DefaultError, Shown, Key>,
) {
  return useSuspenseQuery(options).data;
}
