import {
  CancelledError,
  notifyManager,
  QueryClient,
} from "@tanstack/react-query";
import type {
  DefaultedQueryObserverOptions,
  DefaultError,
  InvalidateOptions,
  InvalidateQueryFilters,
  Query,
  QueryClientConfig,
  QueryKey,
  QueryObserverOptions,
  RefetchOptions,
  RefetchQueryFilters,
} from "@tanstack/react-query";

import { RequestError } from "#/lib/request-error.ts";
import { untilStopped } from "#/lib/timer.ts";

const NOT_FOUND_MAY_SAY = new Set(["isNotFound", "routeId", "throw"]);

const isPlainNotFound = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  "isNotFound" in error &&
  error.isNotFound === true &&
  Object.keys(error).every((name) => NOT_FOUND_MAY_SAY.has(name));

const mayCross = (error: unknown) =>
  error instanceof RequestError ||
  isPlainNotFound(error) ||
  (error instanceof Error && "digest" in error);

const isKnown = ({ options }: { options: { queryFn?: unknown } }) =>
  typeof options.queryFn === "function";

class RefreshingClient extends QueryClient {
  public readonly askers = new WeakMap<object, () => Promise<unknown>>();

  public override defaultQueryOptions<
    Answer = unknown,
    Failure = DefaultError,
    Shown = Answer,
    Kept = Answer,
    Key extends QueryKey = QueryKey,
    Page = never,
  >(
    options:
      | QueryObserverOptions<Answer, Failure, Shown, Kept, Key, Page>
      | DefaultedQueryObserverOptions<Answer, Failure, Shown, Kept, Key>,
  ) {
    const asked = super.defaultQueryOptions(options);
    const query = this.getQueryCache().get<Answer, Failure, Kept, Key>(
      asked.queryHash,
    );
    if (query !== undefined && isKnown({ options: asked })) {
      this.askers.set(query, async () => query.fetch(asked));
    }
    return asked;
  }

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

const NOT_READ = {
  status: "pending",
  fetchStatus: "idle",
  error: null,
  fetchFailureCount: 0,
  fetchFailureReason: null,
} as const;

function readAnewInBrowser(client: RefreshingClient) {
  const fromServer = new WeakSet<object>();
  client.getQueryCache().subscribe((event) => {
    const { query } = event;
    const mayStart = (error: unknown) =>
      query.state.data === undefined && mayRepeat(error);
    if (event.type === "added") {
      if (!isKnown(query) && mayStart(query.state.error)) {
        query.setState(NOT_READ);
      }
    } else if (event.type === "updated" && event.action.type === "fetch") {
      if (isKnown(query)) {
        fromServer.delete(query);
      } else {
        fromServer.add(query);
      }
    } else if (
      event.type === "updated" &&
      event.action.type === "failed" &&
      fromServer.delete(query) &&
      mayStart(event.action.error)
    ) {
      void query.cancel({ silent: true });
      query.setState(NOT_READ);
      client.askers
        .get(query)?.()
        .catch(() => undefined);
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
