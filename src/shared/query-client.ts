import { QueryClient } from "@tanstack/react-query";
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
    await query.promise?.catch(() => undefined);
    await super.invalidateQueries(
      { predicate: (each) => each === query, refetchType },
      options,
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
      const isOnScreen =
        type !== "none" &&
        query.isActive() &&
        query.state.fetchStatus === "fetching";
      const again = this.#readAgain(query, type, options);
      if (isOnScreen) {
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
