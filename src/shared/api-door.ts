import {
  checkLimits,
  isRead,
  isStream,
  limitFor,
  matches,
  neverSendAgain,
  WITHOUT_BODY,
} from "#/lib/api-limits.ts";
import type { Limits } from "#/lib/api-limits.ts";
import { log } from "#/lib/log.ts";
import { runAfter } from "#/lib/timer.ts";

type Door = {
  readonly apiUrl: () => string;
  readonly allowed: readonly `/${string}`[];
  readonly cookies: readonly string[];
  readonly headersToApi?: readonly string[];
  readonly headersToBrowser?: readonly string[];
  readonly openToOtherSites?: readonly `/${string}`[];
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
const ASKS_FIRST = [
  "access-control-request-headers",
  "access-control-request-method",
];
const PERMISSION = [
  "access-control-allow-credentials",
  "access-control-allow-headers",
  "access-control-allow-methods",
  "access-control-allow-origin",
  "access-control-expose-headers",
  "access-control-max-age",
];
const OWN = new Set([
  "accept-encoding",
  "connection",
  "content-encoding",
  "content-length",
  "cookie",
  "host",
  "set-cookie",
  "transfer-encoding",
  "x-accel-buffering",
]);
const STORES = /(?:^|-)cache-control$|^(?:surrogate-control|expires)$/u;
const FROM_EVERY_BROWSER =
  /^(?:sec-.+|accept-language|date|dnt|keep-alive|pragma|priority|referer|te|upgrade-insecure-requests|user-agent)$/u;
const BEARER = /^Bearer +\S+$/iu;
const FORM =
  /^(?:application\/x-www-form-urlencoded|multipart\/form-data|text\/(?:plain|ping))\b/iu;
const SAFE_NAME = /^[\w-]{1,64}$/u;
const TOKEN = "[!#$%&'+\\-.^_`|~0-9A-Za-z]+";
const COOKIE_NAME = new RegExp(`^${TOKEN}\\*?$`, "u");
const EVERY_SAFE_COOKIE = /^__(?:Host|Secure|Http|Host-Http)-\*$/iu;
const PLAIN_TOKEN = new RegExp(`^${TOKEN}$`, "u");
const PICTURE = /^image\/[\w.+-]+(?:\s*;[^,]*)?$/iu;
const CACHE_PART = /^(?<name>[a-z-]+)(?:=(?<value>\w+))?$/u;
const ONE_WORD = /^(?:[A-Z]{1,20}|[a-z]{1,20}(?:[A-Z][a-z]{1,20}){0,3}\d?)$/u;
const PLAIN_WORDS =
  /^(?:[_-]*[a-z]{1,20}(?:[_-]+[a-z]{1,20})*[_-]*|[A-Z]{1,6}(?:[_-][A-Z]{1,6})+)$/u;
const STANDARD_START = /^__(?:Host|Secure)-/u;
const FIRST_WORD = /^[_-]*[a-z]{1,20}[_-]/u;
const MOST_NAMES = 100;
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
const BROKEN = {
  status: 400,
  code: "invalid_request",
  message: "The request did not arrive whole.",
};
const OTHER_SITE = {
  status: 403,
  code: "forbidden",
  message: "Another website may not do this.",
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
    { status, headers: { ...headers, "cache-control": "private, no-store" } },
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

function warnOnce() {
  const known = new Map<string, Set<string>>();
  return (message: string, name: string) => {
    const names = known.get(message) ?? new Set();
    if (!names.has(name) && names.size < MOST_NAMES) {
      known.set(message, names.add(name));
      log.warn(message, { name });
    }
  };
}

const safeName = (name: string) => (SAFE_NAME.test(name) ? name : "*");

function safeCookie(name: string) {
  if (!SAFE_NAME.test(name)) {
    return "*";
  }
  const start = STANDARD_START.exec(name)?.[0] ?? "";
  const own = name.slice(start.length);
  return ONE_WORD.test(own) || PLAIN_WORDS.test(own)
    ? name
    : `${start}${FIRST_WORD.exec(own)?.[0] ?? ""}*`;
}

type Warn = ReturnType<typeof warnOnce>;

const isOwn = (name: string) => OWN.has(name) || STORES.test(name);

function pick(
  source: Headers,
  names: readonly string[],
  warn: (name: string) => void,
) {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const picked = new Headers();
  for (const [name, value] of source) {
    if (wanted.has(name) && !isOwn(name)) {
      picked.set(name, value);
    } else if (!isOwn(name) && !FROM_EVERY_BROWSER.test(name)) {
      warn(safeName(name));
    }
  }
  return picked;
}

function nameOf(cookie: string) {
  const name = /^(?<name>[^=]*)=/u.exec(cookie)?.groups?.name ?? "";
  return /[^\t -~]/u.test(name) ? name : name.trim();
}

function passesCookie(cookie: string, { cookies }: Door, warn: Warn) {
  const name = nameOf(cookie);
  const isNamed = cookies.some((each) =>
    each.endsWith("*")
      ? PLAIN_TOKEN.test(name) &&
        name.length >= each.length &&
        name.startsWith(each.slice(0, -1))
      : name === each,
  );
  if (isNamed) {
    return true;
  }
  if (name !== "") {
    warn("the door dropped a cookie that it does not name", safeCookie(name));
  }
  return false;
}

function headersForApi(request: Request, door: Door, warn: Warn) {
  const sent = pick(
    request.headers,
    [...TO_API, ...(door.headersToApi ?? [])],
    (name) =>
      warn("the door dropped a header to the API that it does not name", name),
  );
  const added = door.addHeaders?.(request) ?? {};
  for (const [name, value] of Object.entries(added)) {
    sent.set(name, value);
  }
  const cookie = (request.headers.get("cookie") ?? "")
    .split(";")
    .filter((each) => passesCookie(each, door, warn))
    .map((each) => each.trim())
    .join("; ");
  if (cookie !== "") {
    sent.set("cookie", cookie);
  }
  sent.set("accept-encoding", "identity");
  return sent;
}

const partsOf = (value: string | null | undefined) =>
  (value ?? "").split(",").map((part) => part.trim().toLowerCase());

function cacheControl(answer: Response, method: string) {
  const { status, headers } = answer;
  const cache = headers.get("cache-control");
  const parts = partsOf(cache).map(
    (part) => CACHE_PART.exec(part)?.groups ?? {},
  );
  const isClear = parts.every(({ name }) => name !== undefined);
  const has = (word: string) =>
    isClear && parts.some(({ name }) => name === word);
  const [time, ...more] = parts.filter(({ name }) => name === "max-age");
  const seconds = time?.value ?? "";
  const mayBeKept =
    status === 200 &&
    isRead(method) &&
    PICTURE.test(headers.get("content-type") ?? "") &&
    !headers.has("set-cookie") &&
    isClear &&
    !has("no-store") &&
    !has("no-cache") &&
    more.length === 0 &&
    /^[1-9]\d*$/u.test(seconds);
  const isWhole =
    isStream(answer) ||
    partsOf(cache?.replaceAll(/"[^"]*"/gu, "")).includes("no-transform");
  return `private, ${mayBeKept ? `max-age=${seconds}` : "no-store"}${isWhole ? ", no-transform" : ""}`;
}

const mayNotWait = (answer: Response) =>
  isStream(answer) ||
  partsOf(answer.headers.get("x-accel-buffering")).every(
    (part) => part === "no",
  );

function headersForBrowser(
  answer: Response,
  { door, warn, method }: { door: Door; warn: Warn; method: string },
) {
  const passed = pick(
    answer.headers,
    [...TO_BROWSER, ...(door.headersToBrowser ?? [])],
    (name) =>
      warn(
        "the door dropped a header to the browser that it does not name",
        name,
      ),
  );
  const length = answer.headers.get("content-length");
  if (length !== null && !answer.headers.has("content-encoding")) {
    passed.set("content-length", length);
  }
  for (const cookie of answer.headers.getSetCookie()) {
    if (passesCookie(cookie, door, warn)) {
      passed.append("set-cookie", cookie);
    }
  }
  if (mayNotWait(answer)) {
    passed.set("x-accel-buffering", "no");
  }
  passed.set("cache-control", cacheControl(answer, method));
  return passed;
}

function isOwnAddress(origin: string, { headers, url }: Request) {
  if (!URL.canParse(origin)) {
    return false;
  }
  const { protocol, host } = new URL(origin);
  const list = (headers.get("x-forwarded-host") ?? "").split(",");
  const outer = (list.at(-1) ?? "").trim();
  const inner = headers.get("host") ?? new URL(url).host;
  const own = `${protocol}//${outer === "" ? inner : outer}`;
  const isEncrypted =
    url.startsWith("https:") ||
    /\bhttps\b/iu.test(headers.get("x-forwarded-proto") ?? "");
  return (
    (protocol === "https:" || (protocol === "http:" && !isEncrypted)) &&
    URL.canParse(own) &&
    new URL(own).host === host
  );
}

function isFromOtherSite(request: Request) {
  const { method, headers } = request;
  const origin = headers.get("origin");
  const site = headers.get("sec-fetch-site");
  const type = headers.get("content-type");
  const isOwnProgram =
    BEARER.test(headers.get("authorization") ?? "") &&
    (origin === null || !headers.has("cookie"));
  if (isRead(method) || site === "same-origin" || isOwnProgram) {
    return false;
  }
  if (site === "cross-site" || site === "same-site") {
    return true;
  }
  return origin === null
    ? (site !== null || type !== null) && FORM.test(type ?? "text/plain")
    : !isOwnAddress(origin, request);
}

async function partsWithin(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  max: number,
) {
  const parts: Uint8Array<ArrayBuffer>[] = [];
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
  signal: AbortSignal,
) {
  if (isRead(method) || body === null) {
    return null;
  }
  if (max === undefined) {
    return body;
  }
  if (Number(headers.get("content-length")) > max) {
    return TOO_LARGE;
  }
  try {
    const whole = new TransformStream<
      Uint8Array<ArrayBuffer>,
      Uint8Array<ArrayBuffer>
    >();
    const parts = await partsWithin(body.pipeThrough(whole, { signal }), max);
    return parts === undefined ? TOO_LARGE : new Blob(parts);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return BROKEN;
  }
}

type Asked = {
  readonly door: Door;
  readonly path: string;
  readonly route: string;
  readonly warn: Warn;
};

async function ask(request: Request, { door, path, route, warn }: Asked) {
  const { method, signal } = request;
  const { search } = new URL(request.url);
  const late = new AbortController();
  const ms = limitFor(method, path, door.slower ?? {}) - BEFORE_THE_BROWSER_MS;
  const stop = runAfter(ms, () => late.abort());
  const either = AbortSignal.any([signal, late.signal]);
  try {
    const body = await bodyOf(request, door.maxBodyBytes, either);
    if (body !== null && "status" in body) {
      return refuse(body);
    }
    const answer = await fetch(
      `${door.apiUrl().replace(/\/+$/u, "")}${path}${search}`,
      {
        method,
        headers: headersForApi(request, door, warn),
        body,
        redirect: "manual",
        cache: "no-store",
        signal: either,
        ...(body && { duplex: "half" }),
      },
    );
    neverSendAgain(method, answer);
    return new Response(WITHOUT_BODY.has(answer.status) ? null : answer.body, {
      status: answer.status,
      headers: headersForBrowser(answer, { door, warn, method }),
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

function nameOfPath(path: string, { allowed }: Door) {
  const named = new Set(allowed.flatMap((route) => route.split("/")));
  const parts = path.split("/").slice(1, 4);
  return `/${parts.map((part, index) => (index < 2 && named.has(part) ? part : "*")).join("/")}`;
}

const openedTo = (door: Door): Door => ({
  ...door,
  headersToApi: [...(door.headersToApi ?? []), ...ASKS_FIRST],
  headersToBrowser: [...(door.headersToBrowser ?? []), ...PERMISSION],
});

async function pass(request: Request, door: Door, warn: Warn) {
  const path = pathOf(new URL(request.url).pathname);
  if (path === undefined) {
    return refuse(NOT_FOUND);
  }
  const isIn = (routes: Door["allowed"]) =>
    routes.find((each) => matches(path, each));
  const route = isIn(door.allowed);
  if (route === undefined) {
    warn(
      "the door refused an address that it does not name",
      nameOfPath(path, door),
    );
    return refuse(NOT_FOUND);
  }
  const isOpen = isIn(door.openToOtherSites ?? []) !== undefined;
  const asked = { door: isOpen ? openedTo(door) : door, path, route, warn };
  if (!METHODS.includes(request.method)) {
    return isOpen && request.method === "OPTIONS"
      ? ask(request, asked)
      : refuse(WRONG_METHOD);
  }
  if (!isOpen && isFromOtherSite(request)) {
    warn("the door refused a change from another website", route);
    return refuse(OTHER_SITE);
  }
  return ask(request, asked);
}

export function openDoor(door: Door) {
  checkLimits(door.slower ?? {});
  if (
    !door.cookies.every(
      (name) => COOKIE_NAME.test(name) && !EVERY_SAFE_COOKIE.test(name),
    )
  ) {
    throw new TypeError(
      "Name each cookie of the door. A name may have one * only at the end, after its fixed start.",
    );
  }
  const warn = warnOnce();
  return async (request: Request) => pass(request, door, warn);
}
