/** Loaded by `jigo test` before any other code. It answers calls to outside services. */
import { appendFileSync } from "node:fs";
import process from "node:process";

import { afterEach, beforeEach } from "vitest";

type Answer = (
  request: Request,
  params: Record<string, string | undefined>,
) => Response | undefined | Promise<Response | undefined>;
type Fake = { method: string; url: URLPattern; answer: Answer };

const HERE = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/u;
const real = globalThis.fetch;
const fakes: Fake[] = [];
const missed = process.env.JIGO_MISSED ?? "";
let shared = 0;

/** Answers one address: fake("GET https://api.test/users/:id", (request, { id }) => Response.json({ id })). ALL answers any method. The newest fake wins; one that returns nothing leaves the call to an older one. One made inside a test ends with it. */
export function fake(address: string, answer: Answer) {
  const [method = "", url = ""] = address.split(" ");
  fakes.push({ method, url: new URLPattern(url), answer });
}

async function whenStopped({ signal }: Request) {
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  signal.addEventListener("abort", stop);
  signal.throwIfAborted();
  return promise;
}

/** The run reads this file at the end. Written at once, so it is there even when the process stops. */
function refuse(call: string): never {
  appendFileSync(missed, `${call}\n`);
  throw new TypeError(
    `Nothing answers ${call}. Add fake("${call}", () => Response.json(...)) from @mapringg/jigo/fake.`,
  );
}

async function answerFrom(
  [newest, ...older]: Fake[],
  request: Request,
): Promise<Response | undefined> {
  if (!newest) {
    return undefined;
  }
  const { method, url, answer } = newest;
  const found = [request.method, "ALL"].includes(method)
    ? url.exec(request.url)
    : null;
  const response =
    found && (await answer(request.clone(), found.pathname.groups));
  return response ?? answerFrom(older, request);
}

/** Like the real fetch: no answer, or a redirect that the caller refuses, is an error. */
function asFetched(response: Response, { url, redirect }: Request) {
  const isMoved = [301, 302, 303, 307, 308].includes(response.status);
  if (response.type === "error" || (isMoved && redirect === "error")) {
    throw new TypeError(`${url} did not answer, or it sent a redirect.`);
  }
  return Object.defineProperty(response, "url", {
    configurable: true,
    value: url,
  });
}

async function answered(input: string | URL | Request, init?: RequestInit) {
  const request =
    input instanceof Request
      ? new Request(input, init)
      : new Request(String(input), init);
  const response = await Promise.race([
    whenStopped(request),
    answerFrom(fakes.toReversed(), request),
  ]);
  if (response) {
    return asFetched(response, request);
  }
  if (HERE.test(new URL(request.url).hostname)) {
    return real(request);
  }
  // Without the part after "?", which can hold a password or a token.
  const { origin, pathname } = new URL(request.url);
  return refuse(`${request.method} ${origin}${pathname}`);
}

globalThis.fetch = Object.assign(answered, { preconnect: real.preconnect });

beforeEach(() => {
  shared = fakes.length;
});

afterEach(() => {
  fakes.length = shared;
});
