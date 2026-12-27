import { app } from "#/app.ts";
import { env } from "#/env.ts";
import { log } from "#/lib/log.ts";
import { runAfter } from "#/lib/timer.ts";

const server = Bun.serve({
  fetch: app.fetch,
  hostname: env.LISTEN_HOST,
  port: env.PORT,
  idleTimeout: 60,
});
log.info("listening", { port: server.port, nodeEnv: env.NODE_ENV });

async function shutDown(signal: string) {
  log.info("shutting down", { signal });
  runAfter(env.SHUTDOWN_TIMEOUT_MS, () => {
    log.warn("shutdown timed out", { timeoutMs: env.SHUTDOWN_TIMEOUT_MS });
    void server.stop(true);
  });
  await server.stop();
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => void shutDown(signal));
}
