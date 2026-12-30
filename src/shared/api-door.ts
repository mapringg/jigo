import { isRead, isStream, limitFor, matches } from "#/lib/api-limits.ts";
import type { Limits } from "#/lib/api-limits.ts";
import { log } from "#/lib/log.ts";
import { runAfter } from "#/lib/timer.ts";

type Door = {
  readonly apiUrl: () => string;
  readonly allowed: readonly `/${string}`[];
  readonly cookies: readonly string[];
  readonly headers?: readonly string[];
  readonly addHeaders?: (request: Request) => Readonly<Record<string, string>>;
  readonly maxBodyBytes?: number;
  readonly slower?: Limits;
};

type Refusal = {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly headers?: Readonly<Record<string, string>>;
};

const METHODS = ["GET", "HEAD", "POST", "PATCH", "DELETE"];
const TO_API = ["accept", "content-type", "origin", "sec-fetch-site"];
const TO_BROWSER = [
  "content-disposition",
  "content-security-policy",
  "content-type",
  "location",
  "retry-after",
  "x-content-type-options",
];
const OWN = new Set([
  "accept-encoding",
  "cache-control",
  "connection",
  "content-encoding",
  "content-length",
  "cookie",
  "host",
  "set-cookie",
  "transfer-encoding",
]);
const WITHOUT_BODY = new Set([204, 205, 304]);
const BEFORE_THE_BROWSER_MS = 1000;

const NOT_FOUND = {
  status: 404,
  code: "not_found",
  message: "The resource was not found.",
};
const TOO_LARGE = {
  status: 413,
  code: "too_large",
  message: "The request is too large.",
};
const WRONG_METHOD = {
  status: 405,
  code: "invalid_request",
  message: "The request is invalid.",
  headers: { allow: METHODS.join(", ") },
};

function refuse(
  { status, code, message, headers }: Refusal,
  requestId: string = crypto.randomUUID(),
) {
  return Response.json(
    { error: { code, message, requestId } },
    { status, headers: { ...headers } },
  );
}

const encoded = (part: string) =>
  encodeURIComponent(part).replaceAll(
    /%(?:24|26|2B|2C|3A|3D|40)/gu,
    decodeURIComponent,
  );

function pathOf(pathname: string) {
  try {
    const parts = pathname.split("/").map((part) => decodeURIComponent(part));
    const [start, ...rest] = parts;
    const isPlain =
      start === "" && rest.every((part) => !["", ".", ".."].includes(part));
    return isPlain ? parts.map((part) => encoded(part)).join("/") : undefined;
  } catch {
    return undefined;
  }
}

function pick(source: Headers, names: readonly string[]) {
  const picked = new Headers();
  for (const name of names) {
    const value = source.get(name);
    if (value !== null && !OWN.has(name.toLowerCase())) {
      picked.set(name, value);
    }
  }
  return picked;
}

const nameOf = (cookie: string) => (cookie.split("=", 1)[0] ?? "").trim();

function headersToApi(
  request: Request,
  { cookies, headers = [], addHeaders }: Door,
) {
  const sent = pick(request.headers, [...TO_API, ...headers]);
  for (const [name, value] of Object.entries(addHeaders?.(request) ?? {})) {
    sent.set(name, value);
  }
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .filter((each) => cookies.includes(nameOf(each)))
    .map((each) => each.trim())
    .join("; ");
  if (cookie !== "") {
    sent.set("cookie", cookie);
  }
  sent.set("accept-encoding", "identity");
  return sent;
}

function headersToBrowser(answer: Response, { cookies, headers = [] }: Door) {
  const passed = pick(answer.headers, [...TO_BROWSER, ...headers]);
  const length = answer.headers.get("content-length");
  if (length !== null && !answer.headers.has("content-encoding")) {
    passed.set("content-length", length);
  }
  for (const cookie of answer.headers.getSetCookie()) {
    if (cookies.includes(nameOf(cookie))) {
      passed.append("set-cookie", cookie);
    } else {
      log.warn("the door dropped a cookie that it does not name");
    }
  }
  if (isStream(answer)) {
    passed.set("x-accel-buffering", "no");
  }
  return passed;
}

async function partsWithin(body: ReadableStream<Uint8Array>, max: number) {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of body) {
    size += part.length;
    if (size > max) {
      return undefined;
    }
    parts.push(part);
  }
  return parts;
}

async function bodyOf(
  { method, body, headers }: Request,
  max: number | undefined,
) {
  if (isRead(method) || body === null) {
    return null;
  }
  if (max === undefined) {
    return body;
  }
  if (Number(headers.get("content-length")) > max) {
    return undefined;
  }
  const parts = await partsWithin(body, max);
  return parts && Buffer.concat(parts);
}

type Asked = {
  readonly door: Door;
  readonly path: string;
  readonly route: string;
};

async function ask(request: Request, { door, path, route }: Asked) {
  const { method, signal } = request;
  const { search } = new URL(request.url);
  const late = new AbortController();
  const ms = limitFor(method, path, door.slower ?? {}) - BEFORE_THE_BROWSER_MS;
  const body = await bodyOf(request, door.maxBodyBytes);
  if (body === undefined) {
    return refuse(TOO_LARGE);
  }
  const stop = runAfter(ms, () => late.abort());
  try {
    const answer = await fetch(
      `${door.apiUrl().replace(/\/+$/u, "")}${path}${search}`,
      {
        method,
        headers: headersToApi(request, door),
        body,
        redirect: "manual",
        cache: "no-store",
        signal: AbortSignal.any([signal, late.signal]),
        ...(body && { duplex: "half" }),
      },
    );
    return new Response(WITHOUT_BODY.has(answer.status) ? null : answer.body, {
      status: answer.status,
      headers: headersToBrowser(answer, door),
    });
  } catch (error) {
    const requestId = crypto.randomUUID();
    if (!signal.aborted) {
      log.error("the API did not answer", { requestId, method, route, error });
    }
    return late.signal.aborted
      ? refuse(
          {
            status: 504,
            code: "upstream_timeout",
            message: "The answer took too long.",
          },
          requestId,
        )
      : refuse(
          {
            status: 502,
            code: "upstream_error",
            message: "The API gave no answer.",
          },
          requestId,
        );
  } finally {
    stop();
  }
}

async function pass(request: Request, door: Door) {
  const path = pathOf(new URL(request.url).pathname);
  const route =
    path === undefined
      ? undefined
      : door.allowed.find((each) => matches(path, each));
  if (path === undefined || route === undefined) {
    return refuse(NOT_FOUND);
  }
  return METHODS.includes(request.method)
    ? ask(request, { door, path, route })
    : refuse(WRONG_METHOD);
}

export function openDoor(door: Door) {
  return async (request: Request) => {
    const answer = await pass(request, door);
    answer.headers.set(
      "cache-control",
      isStream(answer)
        ? "private, no-store, no-transform"
        : "private, no-store",
    );
    return answer;
  };
}
