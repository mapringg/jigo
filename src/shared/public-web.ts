import dns from "node:dns/promises";
import { BlockList, isIP } from "node:net";

import { sleep } from "#/lib/timer.ts";

const RESERVED_IPV4 = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const;
const RESERVED_IPV6 = [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
] as const;
const WEB_PORTS = new Set([80, 443]);
const FIRST_FREE_PORT = 1024;
const OTHER_SERVICE_PORTS = new Set([
  1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666,
  6667, 6668, 6669, 6679, 6697, 10_080,
]);
const MAX_REDIRECTS = 10;
const NEXT_ADDRESS_MS = 1500;
const MAX_ANSWER_BYTES = 1_000_000;
const UNKNOWN_STATUS = 599;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const HARMLESS_HEADERS = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "range",
  "sec-fetch-mode",
  "user-agent",
]);

const reserved = new BlockList();
for (const [network, prefix] of RESERVED_IPV4) {
  reserved.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of RESERVED_IPV6) {
  reserved.addSubnet(network, prefix, "ipv6");
}
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");

type PublicCall = {
  readonly headers: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
};

export class NotPublicError extends Error {
  public override name = "NotPublicError";
  public readonly host: string;

  public constructor(host: string) {
    super("The address is not public");
    this.host = host;
  }
}

const withoutBrackets = (host: string) => host.replaceAll(/^\[|\]$/gu, "");

function isPublic(address: string) {
  const family = address.includes("%") ? 0 : isIP(address);
  if (family === 4) {
    return !reserved.check(address, "ipv4");
  }
  return (
    family === 6 &&
    globalIpv6.check(address, "ipv6") &&
    !reserved.check(address, "ipv6")
  );
}

function isWebPort(port: string) {
  const number = Number(port);
  return (
    port === "" ||
    WEB_PORTS.has(number) ||
    (number >= FIRST_FREE_PORT && !OTHER_SERVICE_PORTS.has(number))
  );
}

const isWebAddress = ({ protocol, port, username, password }: URL) =>
  ["http:", "https:"].includes(protocol) &&
  username === "" &&
  password === "" &&
  isWebPort(port);

async function lookUp(host: string, signal: AbortSignal) {
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  signal.addEventListener("abort", stop);
  try {
    signal.throwIfAborted();
    return await Promise.race([dns.lookup(host, { all: true }), stopped]);
  } catch (error) {
    signal.throwIfAborted();
    throw new Error("The lookup failed", { cause: error });
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

async function addressesOf(url: URL, signal: AbortSignal) {
  const literal = withoutBrackets(url.hostname);
  const family = isIP(literal);
  const found =
    family === 0
      ? await lookUp(url.hostname, signal)
      : [{ address: literal, family }];
  if (found.length === 0 || !found.every(({ address }) => isPublic(address))) {
    throw new NotPublicError(url.hostname);
  }
  return found
    .toSorted((one, other) => one.family - other.family)
    .map(({ address }) => address);
}

export async function askAt(
  url: URL,
  address: string,
  { headers, signal }: PublicCall,
) {
  const host = isIP(address) === 6 ? `[${address}]` : address;
  const target = new URL(url);
  target.hostname = host;
  if (
    isIP(address) === 0 ||
    target.hostname !== URL.parse(`http://${host}`)?.hostname
  ) {
    throw new NotPublicError(url.hostname);
  }
  const sent = new Headers(headers);
  sent.set("host", url.host);
  return fetch(target, {
    headers: sent,
    signal,
    redirect: "manual",
    proxy: false,
    decompress: false,
    keepalive: false,
    ...(isIP(withoutBrackets(url.hostname)) === 0 && {
      tls: { serverName: url.hostname.replace(/\.$/u, "") },
    }),
  });
}

async function askNext(
  url: URL,
  addresses: string[],
  call: PublicCall,
): Promise<Response> {
  const address = addresses.shift();
  if (address === undefined) {
    throw new Error("No address is left");
  }
  try {
    return await askAt(url, address, call);
  } catch (error) {
    call.signal.throwIfAborted();
    if (addresses.length === 0) {
      throw error;
    }
    return askNext(url, addresses, call);
  }
}

async function isSilent(answer: Promise<Response>) {
  const done = new AbortController();
  try {
    return await Promise.race([
      sleep(NEXT_ADDRESS_MS, done.signal).then(() => true),
      answer.then(
        () => false,
        () => false,
      ),
    ]);
  } finally {
    done.abort();
  }
}

async function askTwoAtOnce(
  url: URL,
  addresses: string[],
  { headers, signal }: PublicCall,
) {
  const ask = () => {
    const stop = new AbortController();
    const answer = askNext(url, addresses, {
      headers,
      signal: AbortSignal.any([signal, stop.signal]),
    });
    return { answer, stop: () => stop.abort() };
  };
  const first = ask();
  if (addresses.length === 0 || !(await isSilent(first.answer))) {
    return first.answer;
  }
  const second = ask();
  try {
    const quickest = await Promise.any([
      first.answer.then((response) => ({ response, other: second })),
      second.answer.then((response) => ({ response, other: first })),
    ]);
    quickest.other.stop();
    return quickest.response;
  } catch {
    signal.throwIfAborted();
    return first.answer;
  }
}

async function drop({ body }: Response) {
  await body?.cancel().catch(() => undefined);
}

const headersFor = (next: URL, from: URL, headers: PublicCall["headers"]) =>
  next.origin === from.origin
    ? headers
    : Object.fromEntries(
        Object.entries(headers).filter(([name]) =>
          HARMLESS_HEADERS.has(name.toLowerCase()),
        ),
      );

async function follow(
  url: URL,
  call: PublicCall,
  redirectsLeft: number,
): Promise<{ readonly url: URL; readonly response: Response }> {
  if (!isWebAddress(url)) {
    throw new NotPublicError(url.hostname);
  }
  const addresses = await addressesOf(url, call.signal);
  const response = await askTwoAtOnce(url, addresses, call);
  const next = response.headers.get("location");
  if (!REDIRECTS.has(response.status) || next === null) {
    return { url, response };
  }
  await drop(response);
  if (redirectsLeft === 0) {
    throw new Error("Too many redirects");
  }
  const location = new URL(Buffer.from(next, "latin1").toString(), url);
  const headers = headersFor(location, url, call.headers);
  return follow(location, { ...call, headers }, redirectsLeft - 1);
}

function limited(
  { body, status, statusText, headers }: Response,
  maxBytes: number,
) {
  let size = 0;
  const count = new TransformStream<Uint8Array, Uint8Array>({
    transform: (part, answer) => {
      size += part.byteLength;
      if (size > maxBytes) {
        throw new Error(`The answer is longer than ${maxBytes} bytes`);
      }
      answer.enqueue(part);
    },
  });
  const isKnown = status >= 200 && status <= 599;
  const response = new Response(body?.pipeThrough(count) ?? null, {
    headers,
    statusText,
    status: isKnown ? status : UNKNOWN_STATUS,
  });
  if (isKnown) {
    return response;
  }
  return Object.defineProperty(response, "status", { value: status });
}

export async function askPublic<T>(
  url: URL,
  {
    headers,
    signal,
    maxBytes = MAX_ANSWER_BYTES,
  }: PublicCall & { readonly maxBytes?: number },
  read: (response: Response, url: URL) => Promise<T>,
) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) {
    throw new RangeError("maxBytes is a whole number, at least 0");
  }
  const done = new AbortController();
  const call = {
    headers: Object.fromEntries(new Headers(headers)),
    signal: AbortSignal.any([signal, done.signal]),
  };
  try {
    const last = await follow(new URL(url), call, MAX_REDIRECTS);
    const response = limited(last.response, maxBytes);
    try {
      return await read(response, last.url);
    } finally {
      void drop(response);
    }
  } finally {
    done.abort();
  }
}
