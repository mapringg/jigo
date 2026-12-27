/** Loaded by `jigo test` before any other code. It answers calls to outside services. */
import { appendFileSync } from "node:fs";
import process from "node:process";

import { afterEach, beforeEach } from "vitest";

type Answer = (
  request: Request,
  params: Record<string, string | undefined>,
) => Response | Promise<Response>;
type Fake = { method: string; url: URLPattern; answer: Answer };

const HERE = /^(?:localhost|127(?:\.\d+){3}|\[::1\])$/u;
const real = globalThis.fetch;
const fakes: Fake[] = [];
const missed = process.env.JIGO_MISSED ?? "";
let shared = 0;

/** Answers one address: fake("GET https://api.test/users/:id", (request, { id }) => Response.json({ id })). The newest fake wins. One made inside a test ends with it. */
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

async function answered(input: string | URL | Request, init?: RequestInit) {
  const request =
    input instanceof Request
      ? new Request(input, init)
      : new Request(String(input), init);
  const found = fakes.findLast(
    ({ method, url }) => method === request.method && url.test(request.url),
  );
  if (found) {
    const params = found.url.exec(request.url)?.pathname.groups ?? {};
    return Promise.race([
      whenStopped(request),
      Promise.resolve(found.answer(request, params)),
    ]);
  }
  if (HERE.test(new URL(request.url).hostname)) {
    return real(input, init);
  }
  return refuse(`${request.method} ${request.url}`);
}

globalThis.fetch = Object.assign(answered, { preconnect: real.preconnect });

// Without this file, jigo test knows that the fake did not load.
appendFileSync(missed, "");

beforeEach(() => {
  shared = fakes.length;
});

afterEach(() => {
  fakes.length = shared;
});
