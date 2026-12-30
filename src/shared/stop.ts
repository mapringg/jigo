import { log } from "#/lib/log.ts";
import { runAfter } from "#/lib/timer.ts";

function giveUp(ms: number) {
  log.error("did not stop in time", { limitMs: ms });
  process.exit(1);
}

export function stopOnSignals(ms: number, stop: () => Promise<unknown>) {
  const state = { isStopping: false };
  const end = async (signal: string) => {
    const startedAt = performance.now();
    try {
      const stopped = stop();
      log.info("stopping", { signal });
      await stopped;
    } catch (error) {
      log.error("did not stop cleanly", { error });
      process.exit(1);
    }
    if (performance.now() - startedAt > ms) {
      giveUp(ms);
    }
    log.info("stopped");
    process.exit(0);
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      if (state.isStopping) {
        return;
      }
      state.isStopping = true;
      runAfter(ms, () => giveUp(ms));
      void end(signal);
    });
  }
}
