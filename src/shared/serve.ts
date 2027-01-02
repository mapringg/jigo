import { log } from "#/lib/log.ts";

type Settings = {
  readonly fetch: (
    request: Request,
    server: Bun.Server<undefined>,
  ) => Response | Promise<Response>;
  readonly hostname: string;
  readonly port: number;
  readonly maxRequestBodySize?: number;
  readonly about?: Readonly<Record<string, unknown>>;
};

const LONGEST_SILENCE_SECONDS = 255;
const NO_LIMIT = 0;

const isStreamed = ({ headers }: Response) =>
  /^text\/event-stream/iu.test(headers.get("content-type") ?? "");

function answerFailure(error: Error) {
  const requestId = crypto.randomUUID();
  log.error("request failed", { requestId, error });
  return Response.json(
    {
      error: { code: "internal", message: "Something went wrong.", requestId },
    },
    { status: 500, headers: { "cache-control": "private, no-store" } },
  );
}

export function serve({
  fetch: answer,
  hostname,
  port,
  maxRequestBodySize = Number.MAX_SAFE_INTEGER,
  about = {},
}: Settings) {
  const server = Bun.serve({
    development: false,
    hostname,
    port,
    idleTimeout: LONGEST_SILENCE_SECONDS,
    maxRequestBodySize,
    error: answerFailure,
    fetch: async (request, self) => {
      self.timeout(request, NO_LIMIT);
      const state = { isStreamed: false };
      try {
        const response = await answer(request, self);
        state.isStreamed = isStreamed(response);
        return response;
      } finally {
        if (!state.isStreamed) {
          self.timeout(request, LONGEST_SILENCE_SECONDS);
        }
      }
    },
  });
  log.info("listening", { ...about, port: server.port });
  return server;
}
