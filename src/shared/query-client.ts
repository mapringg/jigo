import {
  CancelledError,
  notifyManager,
  QueryClient,
} from "@tanstack/react-query";
import type {
  InvalidateOptions,
  InvalidateQueryFilters,
  Query,
  QueryClientConfig,
  QueryKey,
  RefetchOptions,
  RefetchQueryFilters,
} from "@tanstack/react-query";

import { RequestError } from "#/lib/request-error.ts";
import { untilStopped } from "#/lib/timer.ts";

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

  async #untilItFails(
    query: Query,
    work: Promise<void>,
    options?: RefetchOptions,
  ) {
    if (options?.throwOnError === true) {
      await work;
      return;
    }
    const failed = new AbortController();
    const cache = this.getQueryCache();
    const look = (isPaused: boolean) => {
      if (isPaused || query.state.fetchFailureCount > 0) {
        failed.abort();
      }
    };
    const stopLooking = cache.subscribe((event) =>
      look(event.query.state.fetchStatus === "paused"),
    );
    look(cache.findAll({ fetchStatus: "paused" }).length > 0);
    try {
      await untilStopped(async () => work, failed.signal);
    } catch (error) {
      if (!failed.signal.aborted) {
        throw error;
      }
    } finally {
      stopLooking();
    }
  }

  public override async refetchQueries<Key extends QueryKey>(
    filters?: RefetchQueryFilters<Key>,
    options?: RefetchOptions,
  ) {
    const waits = notifyManager.batch(() =>
      this.getQueryCache()
        .findAll(filters)
        .map(async (query) =>
          this.#untilItFails(
            query,
            super.refetchQueries(
              { predicate: (each) => each === query },
              options,
            ),
            options,
          ),
        ),
    );
    await Promise.all(waits);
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
        waits.push(this.#untilItFails(query, again, options));
      } else {
        again.catch(() => undefined);
      }
    }
    await Promise.all(waits);
  }
}

const mayRepeat = (error: unknown) =>
  error instanceof RequestError && error.mayRepeat;

function readAnewInBrowser(client: QueryClient) {
  const fromServer = new WeakSet<object>();
  client.getQueryCache().subscribe((event) => {
    const { query } = event;
    if (event.type === "added" && query.options.queryFn === undefined) {
      fromServer.add(query);
    } else if (
      event.type === "updated" &&
      (event.action.type === "success" || event.action.type === "error") &&
      fromServer.delete(query) &&
      event.action.type === "error" &&
      mayRepeat(event.action.error) &&
      query.state.data === undefined
    ) {
      query.setState({ status: "pending", error: null });
      if (query.isActive()) {
        query.fetch().catch(() => undefined);
      }
    }
  });
}

export function queryClientWith(config: QueryClientConfig = {}): QueryClient {
  const { queries, mutations, ...others } = config.defaultOptions ?? {};
  const client = new RefreshingClient({
    ...config,
    defaultOptions: {
      ...others,
      dehydrate: {
        shouldRedactErrors: (error) => !mayCross(error),
        ...others.dehydrate,
      },
      hydrate: {
        ...others.hydrate,
        queries: { ...others.hydrate?.queries, retry: false },
      },
      queries: {
        ...queries,
        networkMode: "offlineFirst",
        refetchOnReconnect: queries?.refetchOnReconnect ?? true,
        retry: (failures, error) => failures < 1 && mayRepeat(error),
        staleTime: 30_000,
      },
      mutations: { ...mutations, networkMode: "always", retry: false },
    },
  });
  readAnewInBrowser(client);
  return client;
}
