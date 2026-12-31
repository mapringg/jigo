import { notifyManager, QueryClient } from "@tanstack/react-query";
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
import { sleep } from "#/lib/timer.ts";

const LOOK_AGAIN_MS = 100;
const LONGEST_WAIT_MS = 30_000;
const READS_ONE = new Set([
  "query",
  "infiniteQuery",
  "fetchQuery",
  "fetchInfiniteQuery",
  "ensureQueryData",
  "ensureInfiniteQueryData",
]);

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

const isSkipped = (query: Query) => query.isDisabled() || query.isStatic();

const hasLoadedMore = ({
  state,
}: {
  state: { fetchMeta: { fetchMore?: unknown } | null };
}) => state.fetchMeta?.fetchMore !== undefined;

const isEmptied = ({ state }: Query) =>
  state.status === "error" &&
  state.data === undefined &&
  state.fetchStatus === "idle";

function isStored(
  name: string,
  query: Query,
  staleTime: QueryObserverOptions["staleTime"],
) {
  const longest =
    typeof staleTime === "function" ? staleTime(query) : staleTime;
  return (
    query.state.data !== undefined &&
    (name.startsWith("ensure") || !query.isStaleByTime(longest))
  );
}

type Wait = {
  readonly began: number;
  readonly end: AbortController;
  readonly wasActive: boolean;
  readonly earlier: ReadonlySet<object>;
  isReplaced: boolean;
  hasAskedAgain: boolean;
};

class RefreshingClient extends QueryClient {
  public readonly askers = new WeakMap<object, () => Promise<unknown>>();
  public readonly answered = new WeakSet<object>();
  readonly #needs = new WeakMap<object, Set<{ readonly inner: Query }>>();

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
    if (query !== undefined && isKnown({ options })) {
      this.askers.set(query, async () => query.fetch(asked));
    }
    const { queryFn } = asked;
    if (options._defaulted !== true && typeof queryFn === "function") {
      asked.queryFn = async (context) => {
        const client = this.#noting(asked.queryHash);
        return queryFn(Object.assign(context, { client }));
      };
    }
    return asked;
  }

  async #startAnew(query: Query) {
    const ask =
      this.askers.get(query) ??
      (isKnown(query) ? async () => query.fetch() : undefined);
    if (ask === undefined) {
      await query.promise;
      query.invalidate();
      return;
    }
    void query.cancel({ silent: true });
    await ask();
  }

  #noting(hash: string) {
    const cache = this.getQueryCache();
    const needed = new Set<{ readonly inner: Query }>();
    const outer = cache.get(hash);
    if (outer !== undefined) {
      this.#needs.set(outer, needed);
    }
    const note = async (name: string, read: unknown, answer: unknown) => {
      if (typeof read === "object" && read !== null && "queryKey" in read) {
        const key: QueryKey = Array.isArray(read.queryKey) ? read.queryKey : [];
        const { queryHash, staleTime } = this.defaultQueryOptions({
          ...read,
          queryKey: key,
        });
        const inner = cache.get(queryHash);
        if (inner !== undefined && !isStored(name, inner, staleTime)) {
          const need = { inner };
          needed.add(need);
          await Promise.allSettled([answer]);
          needed.delete(need);
        }
      }
    };
    return new Proxy<QueryClient>(this, {
      get: (client, name): unknown => {
        const member: unknown = Reflect.get(client, name, client);
        if (typeof member !== "function") {
          return member;
        }
        const call = (...given: unknown[]): unknown => {
          const result: unknown = Reflect.apply(member, client, given);
          if (typeof name === "string" && READS_ONE.has(name)) {
            void note(name, given[0], result);
          }
          return result;
        };
        return call;
      },
    });
  }

  #isStuck(query: Query, seen = new Set<Query>()): boolean {
    if (seen.has(query)) {
      return false;
    }
    seen.add(query);
    const { fetchStatus, fetchFailureCount } = query.state;
    const needed = this.#needs.get(query) ?? [];
    return (
      fetchStatus === "paused" ||
      (fetchStatus === "fetching" &&
        ((fetchFailureCount > 0 && !hasLoadedMore(query)) ||
          [...needed].some(({ inner }) => this.#isStuck(inner, seen))))
    );
  }

  #savesSince({ earlier }: Wait) {
    return this.getMutationCache()
      .findAll({ status: "pending" })
      .filter((save) => !earlier.has(save));
  }

  #isSaving(wait: Wait) {
    return this.#savesSince(wait).some(
      (save) => !save.state.isPaused && !this.answered.has(save),
    );
  }

  #mayStillShow(query: Query, wait: Wait) {
    const isLate = Date.now() - wait.began > LONGEST_WAIT_MS;
    if (wait.wasActive && !query.isActive()) {
      return false;
    }
    if (query.state.fetchStatus !== "idle" && query.promise !== undefined) {
      const paused = this.getQueryCache().findAll({ fetchStatus: "paused" });
      return !isLate || paused.length === 0;
    }
    if (
      !wait.isReplaced ||
      isSkipped(query) ||
      (isLate && wait.hasAskedAgain)
    ) {
      return false;
    }
    if (isLate || !this.#isSaving(wait)) {
      wait.hasAskedAgain = isLate;
      wait.isReplaced = false;
      void this.#refetch(query);
    }
    return true;
  }

  async #lookAgain(query: Query, wait: Wait) {
    const { signal } = wait.end;
    await sleep(LOOK_AGAIN_MS, signal).catch(() => undefined);
    if (!signal.aborted && this.#mayStillShow(query, wait)) {
      await this.#lookAgain(query, wait);
    }
  }

  async #untilShown(query: Query) {
    if (query.state.fetchStatus === "idle") {
      return;
    }
    const cache = this.getQueryCache();
    const wait: Wait = {
      began: Date.now(),
      end: new AbortController(),
      hasAskedAgain: false,
      isReplaced: false,
      wasActive: query.isActive(),
      earlier: new Set(this.getMutationCache().findAll({ status: "pending" })),
    };
    const look = (isRead: boolean) => {
      wait.isReplaced ||=
        query.state.fetchStatus === "idle" &&
        ((isRead && hasLoadedMore(query)) ||
          this.isMutating() > 1 ||
          this.#savesSince(wait).length > 0);
      if (
        (isRead && !hasLoadedMore(query)) ||
        cache.get(query.queryHash) !== query ||
        isEmptied(query) ||
        this.#isStuck(query)
      ) {
        wait.end.abort();
      }
    };
    const stopLooking = cache.subscribe((event) => {
      look(
        event.query === query &&
          event.type === "updated" &&
          (event.action.type === "error" ||
            (event.action.type === "success" && event.action.manual !== true)),
      );
    });
    look(false);
    await this.#lookAgain(query, wait);
    stopLooking();
  }

  async #refetch(query: Query, options?: RefetchOptions) {
    await super.refetchQueries(
      { predicate: (each) => each === query },
      options,
    );
  }

  public override async refetchQueries<Key extends QueryKey>(
    filters?: RefetchQueryFilters<Key>,
    options?: RefetchOptions,
  ) {
    const waits = notifyManager.batch(() =>
      this.getQueryCache()
        .findAll(filters)
        .filter((query) => !isSkipped(query))
        .map(async (query) => {
          const work = this.#refetch(query, options);
          await (options?.throwOnError === true
            ? work
            : this.#untilShown(query));
        }),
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
    const waits: Promise<unknown>[] = [];
    const matched = this.getQueryCache().findAll(filters);
    notifyManager.batch(() => {
      for (const query of matched) {
        query.invalidate();
      }
    });
    for (const query of matched) {
      const { data, fetchStatus } = query.state;
      const isAsked =
        isAskedFor(query) && (data === undefined || !isSkipped(query));
      if (fetchStatus !== "idle" && (data === undefined || !isAsked)) {
        const work = this.#startAnew(query);
        if (isAsked && options?.throwOnError === true) {
          waits.push(work);
        } else {
          work.catch(() => undefined);
          waits.push(isAsked ? this.#untilShown(query) : Promise.resolve());
        }
      }
    }
    waits.push(
      super.invalidateQueries(filters, { ...options, cancelRefetch: true }),
    );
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

function keepOldPagesOld(client: QueryClient) {
  const old = new WeakSet<object>();
  client.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") {
      return;
    }
    const { action, query } = event;
    if (action.type === "fetch") {
      if (hasLoadedMore(query) && query.state.isInvalidated) {
        old.add(query);
      } else {
        old.delete(query);
      }
    } else if (
      action.type === "success" &&
      action.manual !== true &&
      old.delete(query)
    ) {
      query.invalidate();
    }
  });
}

function noteAnswers(client: RefreshingClient) {
  const cache = client.getMutationCache();
  const { onSuccess, onError } = cache.config;
  cache.config = {
    ...cache.config,
    onSuccess: (...given) => {
      client.answered.add(given[3]);
      return onSuccess?.(...given);
    },
    onError: (...given) => {
      client.answered.add(given[3]);
      return onError?.(...given);
    },
  };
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
  keepOldPagesOld(client);
  noteAnswers(client);
  return client;
}
