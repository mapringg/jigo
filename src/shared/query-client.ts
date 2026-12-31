import { QueryClient } from "@tanstack/react-query";
import type { QueryClientConfig } from "@tanstack/react-query";

import { RequestError } from "#/lib/request-error.ts";

export function queryClientWith(config: QueryClientConfig = {}) {
  const { queries, mutations, ...others } = config.defaultOptions ?? {};
  const client: QueryClient = new QueryClient({
    ...config,
    defaultOptions: {
      ...others,
      dehydrate: {
        shouldRedactErrors: (error) => !(error instanceof RequestError),
        ...others.dehydrate,
      },
      queries: {
        ...queries,
        networkMode: "offlineFirst",
        refetchOnReconnect: queries?.refetchOnReconnect ?? true,
        retry: (failures, error) =>
          failures < 1 &&
          error instanceof RequestError &&
          error.mayRepeat &&
          client.isMutating() === 0,
        staleTime: 30_000,
      },
      mutations: { ...mutations, networkMode: "always", retry: false },
    },
  });
  return client;
}
