/** Loaded by `jigo test` before any other code. It answers calls to outside services. */
import { appendFile } from "node:fs/promises";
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
const missed: string[] = [];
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

async function refuse(call: string): Promise<never> {
  missed.push(call);
  // A clean-up can call after the last check, so jigo test reads this file too.
  await appendFile(process.env.JIGO_MISSED ?? "", `${call}\n`);
  throw new TypeError(`No fake answers ${call}`);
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

// Settings come only from test-settings.json, also in an env.ts that reads a file itself.
process.loadEnvFile = () => undefined;

beforeEach(() => {
  shared = fakes.length;
});

afterEach(() => {
  fakes.length = shared;
  const calls = missed.splice(0);
  if (calls.length > 0) {
    throw new Error(
      `Nothing answers this call: ${calls.join(", ")}. Add fake("${calls[0]}", () => Response.json(...)) from @mapringg/jigo/fake.`,
    );
  }
});
