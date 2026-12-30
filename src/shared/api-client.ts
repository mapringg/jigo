import type { ClientRequestOptions, ClientResponse } from "hono/client";
import { DetailedError, parseResponse } from "hono/client";

import { isRead, isStream, limitFor } from "#/lib/api-limits.ts";
import type { Limits } from "#/lib/api-limits.ts";
import { refusalFrom, RequestError } from "#/lib/request-error.ts";
import { runAfter } from "#/lib/timer.ts";

type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type Options = Pick<ClientRequestOptions, "headers" | "init"> & {
  readonly address: string;
  readonly send?: Send;
  readonly slower?: Limits;
};

type Asked = {
  readonly isReading: boolean;
  readonly end: () => void;
  readonly wait: { late?: RequestError };
};

const answers = new WeakMap<object, Asked>();

const isAbort = (error: unknown) =>
  error instanceof Error && error.name === "AbortError";

function noAnswer(cause: unknown, mayRepeat: boolean) {
  return cause instanceof RequestError ||
    !(cause instanceof Error) ||
    isAbort(cause)
    ? cause
    : new RequestError({ code: "upstream_error", cause, mayRepeat });
}

const pathIn = (address: string) =>
  new URL(address, "http://localhost").pathname.replace(/\/+$/u, "");

export function createApiFetch({
  address,
  send = fetch,
  slower = {},
}: Pick<Options, "address" | "send" | "slower">): Send {
  const start = pathIn(address).length;
  return async (input, init = {}) => {
    const method =
      init.method ?? (input instanceof Request ? input.method : "GET");
    const url = input instanceof Request ? input.url : input.toString();
    const path = pathIn(url).slice(start);
    const isReading = isRead(method);
    const { signal } = init;
    const limit = new AbortController();
    const wait: Asked["wait"] = {};
    const stop = runAfter(limitFor(method, path, slower), () => {
      wait.late = new RequestError({ code: "upstream_timeout" });
      limit.abort(wait.late);
    });
    const leave = () => {
      stop();
      limit.abort(signal?.reason);
    };
    const asked: Asked = {
      isReading,
      wait,
      end: () => {
        stop();
        signal?.removeEventListener("abort", leave);
      },
    };
    if (signal?.aborted === true) {
      leave();
    }
    signal?.addEventListener("abort", leave, { once: true });
    try {
      const response = await send(input, { ...init, signal: limit.signal });
      if (isStream(response)) {
        stop();
      }
      answers.set(response, asked);
      return response;
    } catch (error) {
      asked.end();
      throw (
        wait.late ??
        (signal?.aborted === true ? error : noAnswer(error, isReading))
      );
    }
  };
}

type Input = { readonly param?: Readonly<Record<string, string | undefined>> };

function safeId(id: string | undefined) {
  if (id !== undefined && ["", ".", ".."].includes(id)) {
    throw new RequestError({ status: 404, code: "not_found" });
  }
  return id === undefined ? undefined : encodeURIComponent(id);
}

function withSafeIds(input: Input | undefined) {
  return input?.param === undefined
    ? input
    : {
        ...input,
        param: Object.fromEntries(
          Object.entries(input.param).map(([name, id]) => [name, safeId(id)]),
        ),
      };
}

function encodingIds<Part extends object>(part: Part): Part {
  return new Proxy(part, {
    get: (target, name): unknown => {
      const next: unknown = Reflect.get(target, name);
      return typeof next === "function" ? encodingIds(next) : next;
    },
    apply: (target, _, [input, ...rest]: [Input?, ...unknown[]]): unknown =>
      typeof target === "function"
        ? Reflect.apply(target, undefined, [withSafeIds(input), ...rest])
        : undefined,
  });
}

export function createApiClient<Client extends object>(
  make: (address: string, options: ClientRequestOptions) => Client,
  options: Options,
) {
  const { address, headers, init } = options;
  return encodingIds(
    make(address, {
      ...(headers && { headers }),
      ...(init && { init }),
      fetch: createApiFetch(options),
    }),
  );
}

export async function read<Answer extends ClientResponse<unknown>>(
  request: Promise<Answer>,
) {
  const response = await request;
  const asked = answers.get(response);
  const isReading = asked?.isReading ?? false;
  try {
    return await parseResponse<Answer>(response);
  } catch (error) {
    if (error instanceof DetailedError) {
      throw refusalFrom(response.status, error.detail, isReading);
    }
    throw asked?.wait.late ?? noAnswer(error, isReading);
  } finally {
    asked?.end();
  }
}
