import { rmSync } from "node:fs";

import { PASS, socketOf } from "../fakes/api-door.ts";
import { messageOf } from "../values.ts";

declare const Bun: {
  readonly serve: (options: {
    readonly unix: string;
    readonly idleTimeout: number;
    readonly error: (error: unknown) => Response;
    readonly fetch: (request: Request) => Promise<Response>;
  }) => { readonly stop: (now: boolean) => Promise<void> };
};

type Answer = (
  request: Request,
  pass: () => Promise<Response>,
) => Promise<Response> | Response;
export type AnswerApi = (route: `GET /${string}`, answer: Answer) => void;

export function answersFor(door: string) {
  const claims: { pattern: URLPattern; answer: Answer }[] = [];
  const errors: string[] = [];
  const unix = socketOf(new URL(door).port);
  rmSync(unix, { force: true });
  const server = Bun.serve({
    unix,
    idleTimeout: 0,
    error: (error) => {
      console.error(error);
      errors.push(messageOf(error));
      return new Response(null, { status: 500 });
    },
    fetch: async (request) => {
      const { pathname, search } = new URL(request.url);
      const claim = claims.find(({ pattern }) => pattern.test({ pathname }));
      const headers = new Headers(request.headers);
      headers.set(PASS, "1");
      headers.set("accept-encoding", "identity");
      const pass = async () =>
        fetch(door + pathname + search, { headers, redirect: "manual" });
      return claim?.answer(request, pass) ?? new Response(null, { headers });
    },
  });
  const answerApi: AnswerApi = (route, answer) => {
    if (!/^GET \/[^\s?#]*$/u.test(route)) {
      throw new TypeError(
        `Write a read, such as "GET /api/notes/:id". This is none: ${route}.`,
      );
    }
    const pattern = new URLPattern({ pathname: route.slice(4) });
    claims.unshift({ pattern, answer });
  };
  return { answerApi, errors, end: async () => server.stop(true) };
}
