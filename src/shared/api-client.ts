import type { ClientRequestOptions, ClientResponse } from "hono/client";
import { DetailedError, parseResponse } from "hono/client";

import {
  checkLimits,
  DOOR_ANSWER,
  isRead,
  isStream,
  limitFor,
  READ_MS,
  WITHOUT_BODY,
} from "#/lib/api-limits.ts";
import type { Limits } from "#/lib/api-limits.ts";
import { refuserOfNow, withPerson } from "#/lib/page-person.ts";
import { refusalFrom, RequestError } from "#/lib/request-error.ts";
import { runAfter, throwIfStopped, untilStopped, within } from "#/lib/timer.ts";

type Send = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

type Options = Pick<ClientRequestOptions, "headers" | "init"> & {
  readonly address: string;
  readonly send?: Send;
  readonly slower?: Limits;
};

type Asked = {
  readonly isReading: boolean;
  readonly isFollowed?: boolean;
  readonly signal: AbortSignal | null | undefined;
  readonly wait: { late?: RequestError };
  readonly startLimit: (answer: RequestError["answer"]) => () => void;
  readonly end: () => void;
};

const answers = new WeakMap<object, Asked>();

const isAbort = (error: unknown) =>
  error instanceof Error && error.name === "AbortError";

type Failure = Pick<RequestError, "mayRepeat" | "answer">;

const failure = (cause: unknown, { mayRepeat, answer }: Failure) =>
  cause instanceof RequestError
    ? cause
    : new RequestError({
        code: "upstream_error",
        cause,
        mayRepeat: mayRepeat && cause instanceof Error && !isAbort(cause),
        answer,
      });

const isOnPurpose = (error: unknown) => !(error instanceof Error);

const unanswered = (error: unknown, mayRepeat: boolean) =>
  isOnPurpose(error) ? error : failure(error, { mayRepeat, answer: "none" });

const pathIn = (address: string) =>
  new URL(address, "http://localhost").pathname.replace(/\/+$/u, "");

const storing = ({ cache = "no-store" }: RequestInit) => cache;

const sending = (
  isReading: boolean,
  input: RequestInfo | URL,
  init: RequestInit,
): RequestInit =>
  isReading ? init : { ...withPerson(input, init), redirect: "error" };

const canFollow = () =>
  typeof ReadableStream === "function" && "body" in Response.prototype;

function likeTheFirst(answer: Response, first: Response, asked: Asked) {
  const { url, redirected, type } = first;
  const copy = () =>
    likeTheFirst(Response.prototype.clone.call(answer), first, asked);
  answers.set(answer, asked);
  return Object.defineProperties(answer, {
    url: { value: url },
    redirected: { value: redirected },
    type: { value: type },
    clone: { value: copy },
  });
}

function followed(
  response: Response,
  body: ReadableStream<Uint8Array>,
  asked: Asked,
) {
  const { signal, wait, startLimit, end } = asked;
  const reader = body.getReader();
  const mayBeSilent = isStream(response);
  const parts = new ReadableStream<Uint8Array>(
    {
      pull: async (controller) => {
        const stop = mayBeSilent ? undefined : startLimit("partial");
        try {
          const { done, value } = await reader.read();
          if (done) {
            end();
            controller.close();
          } else {
            controller.enqueue(value);
          }
        } catch (error) {
          end();
          controller.error(
            wait.late ??
              (signal?.aborted === true
                ? (signal.reason ?? error)
                : failure(error, {
                    mayRepeat: asked.isReading,
                    answer: "partial",
                  })),
          );
        } finally {
          stop?.();
        }
      },
      cancel: async (reason) => {
        end();
        await reader.cancel(reason);
      },
    },
    { highWaterMark: 0 },
  );
  const { status, statusText, headers } = response;
  return likeTheFirst(
    new Response(parts, { status, statusText, headers }),
    response,
    { ...asked, isFollowed: true },
  );
}

export function createApiFetch({
  address,
  send = async (...asked) => fetch(...asked),
  slower = {},
}: Pick<Options, "address" | "send" | "slower">): Send {
  checkLimits(slower);
  const start = pathIn(address).length;
  return async (input, init = {}) => {
    const method = (
      init.method ?? (input instanceof Request ? input.method : "GET")
    ).toUpperCase();
    const url = input instanceof Request ? input.url : input.toString();
    const ms = limitFor(method, pathIn(url).slice(start), slower);
    const isReading = isRead(method);
    const signal =
      init.signal === undefined && input instanceof Request
        ? input.signal
        : init.signal;
    throwIfStopped(signal);
    const limit = new AbortController();
    const wait: Asked["wait"] = {};
    const leave = () => limit.abort(signal?.reason);
    const asked: Asked = {
      isReading,
      signal,
      wait,
      startLimit: (answer) =>
        runAfter(ms, () => {
          wait.late = new RequestError({
            code: "upstream_timeout",
            answer,
          });
          limit.abort(wait.late);
        }),
      end: () => signal?.removeEventListener("abort", leave),
    };
    signal?.addEventListener("abort", leave, { once: true });
    const stop = asked.startLimit("none");
    const refuseOtherPerson = refuserOfNow();
    try {
      const response = await send(input, {
        ...sending(isReading, input, init),
        cache: storing(init),
        signal: limit.signal,
      });
      refuseOtherPerson(response, init.cache);
      const body =
        method === "HEAD" || WITHOUT_BODY.has(response.status)
          ? undefined
          : (response.body ?? undefined);
      const answer =
        body !== undefined && canFollow()
          ? followed(response, body, asked)
          : response;
      if (body === undefined) {
        asked.end();
      }
      if (answer === response) {
        answers.set(answer, asked);
      }
      return answer;
    } catch (error) {
      asked.end();
      throw (
        wait.late ??
        (signal?.aborted === true
          ? (signal.reason ?? error)
          : unanswered(error, isReading))
      );
    } finally {
      stop();
    }
  };
}

type Input = { readonly param?: Readonly<Record<string, string | undefined>> };

function inAddress(id: string) {
  try {
    return encodeURIComponent(id);
  } catch {
    return undefined;
  }
}

function safeId(id: string | undefined) {
  if (id === undefined) {
    return undefined;
  }
  const encoded = inAddress(id);
  if (encoded === undefined || ["", ".", ".."].includes(id)) {
    throw new RequestError({ status: 404, code: "not_found" });
  }
  return encoded;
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

const isRequest = (name: string) => /^\$(?!path$|url$|ws$)/u.test(name);

function encodingIds<Part extends object>(
  part: Part,
  init: RequestInit | undefined,
  name = "",
): Part {
  return new Proxy(part, {
    get: (target, key): unknown => {
      const next: unknown = Reflect.get(target, key);
      return typeof next === "function"
        ? encodingIds(next, init, String(key))
        : next;
    },
    apply: (
      target,
      _,
      [input, options, ...rest]: [Input?, ClientRequestOptions?, ...unknown[]],
    ): unknown => {
      const ask = (): unknown =>
        typeof target === "function"
          ? Reflect.apply(target, undefined, [
              withSafeIds(input),
              options,
              ...rest,
            ])
          : undefined;
      return isRequest(name)
        ? untilStopped(async () => ask(), { ...init, ...options?.init }.signal)
        : ask();
    },
  });
}

type Headers = Options["headers"];

function safeHeaders(headers: Headers): Headers {
  return typeof headers === "function"
    ? async () => {
        try {
          return await within(READ_MS, (async () => headers())());
        } catch (error) {
          throw unanswered(error, false);
        }
      }
    : headers;
}

export function createApiClient<Client extends object>(
  make: (address: string, options: ClientRequestOptions) => Client,
  options: Options,
) {
  const { address, init } = options;
  const headers = safeHeaders(options.headers);
  return encodingIds(
    make(address, {
      ...(headers && { headers }),
      ...(init && { init }),
      fetch: createApiFetch(options),
    }),
    init,
  );
}

const DATA = /^(?:application\/(?:[^;\s]+\+)?json|text\/plain)\s*(?:;|$)/iu;

async function dataIn<Answer extends ClientResponse<unknown>>(
  response: Answer,
) {
  const type = response.headers.get("content-type") ?? "";
  if (response.ok && type !== "" && !DATA.test(type)) {
    response.body?.cancel().catch(() => undefined);
    throw new SyntaxError("This is a page or a file, not data");
  }
  const data = await parseResponse<Answer>(response);
  if (type === "" && typeof data === "string" && data !== "") {
    throw new SyntaxError("This answer does not say what it is");
  }
  return data;
}

function missingIn({ headers }: Pick<Response, "headers">, isWhole: boolean) {
  if (headers.get(DOOR_ANSWER) === "none") {
    return "none";
  }
  return isWhole ? undefined : "partial";
}

export async function read<Answer extends ClientResponse<unknown>>(
  request: Promise<Answer>,
) {
  const response = await request;
  const asked = answers.get(response);
  const isReading = asked?.isReading ?? false;
  const stop = asked?.startLimit("partial");
  try {
    return await dataIn(response);
  } catch (error) {
    if (asked?.signal?.aborted === true) {
      throw asked.signal.reason ?? error;
    }
    if (!response.ok) {
      const isWhole = error instanceof DetailedError;
      throw refusalFrom(response.status, isWhole ? error.detail : undefined, {
        isRead: isReading,
        answer: missingIn(response, isWhole),
      });
    }
    if (asked === undefined && isAbort(error)) {
      throw error;
    }
    throw (
      asked?.wait.late ??
      failure(error, {
        mayRepeat: isReading,
        answer: error instanceof SyntaxError ? "unreadable" : "partial",
      })
    );
  } finally {
    stop?.();
    if (asked?.isFollowed !== true) {
      asked?.end();
    }
  }
}
