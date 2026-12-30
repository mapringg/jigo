import { app } from "#/app.ts";
import { env } from "#/env.ts";
import { serve } from "#/lib/serve.ts";
import { stopOnSignals } from "#/lib/stop.ts";

const server = serve({
  fetch: app.fetch,
  hostname: env.LISTEN_HOST,
  port: env.PORT,
});

stopOnSignals(env.SHUTDOWN_TIMEOUT_MS, async () => server.stop());
