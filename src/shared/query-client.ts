import { CancelledError, QueryClient } from "@tanstack/react-query";
import type {
  InvalidateOptions,
  InvalidateQueryFilters,
  Query,
  QueryClientConfig,
  QueryKey,
} from "@tanstack/react-query";

import { RequestError } from "#/lib/request-error.ts";

const mayCross = (error: unknown) =>
  error instanceof RequestError ||
  (error instanceof Error && "digest" in error);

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
    if (
      failure instanceof CancelledError &&
      query.state.fetchStatus === "idle"
    ) {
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
    const isAskedFor = (query: Query) =>
      type === "all" || type === (query.isActive() ? "active" : "inactive");
    const running = this.getQueryCache()
      .findAll(filters)
      .filter(
        (query) =>
          query.state.fetchStatus !== "idle" &&
          (query.state.data === undefined || !isAskedFor(query)),
      );
    const waits = [super.invalidateQueries(filters, options)];
    for (const query of running) {
      const isAwaited =
        isAskedFor(query) && query.state.fetchStatus === "fetching";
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
      dehydrate: {
        shouldRedactErrors: (error) => !mayCross(error),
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
