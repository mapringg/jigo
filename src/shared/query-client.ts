import { CancelledError, QueryClient } from "@tanstack/react-query";
import type {
  InvalidateOptions,
  InvalidateQueryFilters,
  Query,
  QueryClientConfig,
  QueryKey,
} from "@tanstack/react-query";

import { RequestError } from "#/lib/request-error.ts";

class RefreshingClient extends QueryClient {
  async #readAgain(
    query: Query,
    refetchType: NonNullable<InvalidateQueryFilters["refetchType"]>,
    options?: InvalidateOptions,
  ) {
    const failure = await query.promise?.then(
      () => undefined,
      (error: unknown) => error,
    );
    if (failure instanceof CancelledError) {
      return;
    }
    await super.invalidateQueries(
      { predicate: (each) => each === query, refetchType },
      { ...options, cancelRefetch: false },
    );
  }

  public override async invalidateQueries<Key extends QueryKey>(
    filters?: InvalidateQueryFilters<Key>,
    options?: InvalidateOptions,
  ) {
    const type = filters?.refetchType ?? filters?.type ?? "active";
    const firstReads = this.getQueryCache()
      .findAll(filters)
      .filter(
        ({ state }) => state.data === undefined && state.fetchStatus !== "idle",
      );
    const waits = [super.invalidateQueries(filters, options)];
    for (const query of firstReads) {
      const isAskedFor =
        type === "all" || type === (query.isActive() ? "active" : "inactive");
      const isAwaited = isAskedFor && query.state.fetchStatus === "fetching";
      const again = this.#readAgain(query, type, options);
      if (isAwaited) {
        waits.push(again);
      } else {
        again.catch(() => undefined);
      }
    }
    await Promise.all(waits);
  }
}

export function queryClientWith(config: QueryClientConfig = {}): QueryClient {
  const { queries, mutations, ...others } = config.defaultOptions ?? {};
  const client: QueryClient = new RefreshingClient({
    ...config,
    defaultOptions: {
      ...others,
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
