import { ApiError } from "#/lib/errors.ts";
import { parseJson, stringifyJson } from "#/lib/json.ts";
import { timeLimit } from "#/lib/time-limit.ts";

type Schema<T> = { readonly parse: (value: unknown) => T };

export type OutsideCall = Omit<RequestInit, "signal"> & {
  readonly timeoutMs: number;
  readonly signal?: AbortSignal | undefined;
  readonly json?: unknown;
};

function headersOf(headers: RequestInit["headers"], json: unknown) {
  const sent = new Headers(headers);
  if (json !== undefined && !sent.has("content-type")) {
    sent.set("content-type", "application/json");
  }
  return sent;
}

export async function askOutside(
  url: string | URL,
  {
    timeoutMs,
    signal,
    json,
    headers,
    redirect = "error",
    ...init
  }: OutsideCall,
) {
  const limit = timeLimit(timeoutMs);
  return fetch(url, {
    ...init,
    redirect,
    ...(json !== undefined && { body: stringifyJson(json) }),
    headers: headersOf(headers, json),
    signal: signal ? AbortSignal.any([signal, limit]) : limit,
  });
}

export function outsideError(error: unknown) {
  if (error instanceof ApiError) {
    return error;
  }
  const isLate = error instanceof DOMException && error.name === "TimeoutError";
  return new ApiError(isLate ? "upstream_timeout" : "upstream_error", {
    cause: error,
  });
}

export async function readOutside<T>(
  schema: Schema<T>,
  response: Response,
  service = "It",
) {
  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw outsideError(new Error(`${service} answered ${response.status}`));
  }
  try {
    return parseJson(schema, await response.text());
  } catch (error) {
    throw outsideError(error);
  }
}
