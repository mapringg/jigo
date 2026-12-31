import { once } from "node:events";

import { Redis } from "ioredis";

import { createOnce } from "#/lib/create-once.ts";
import { log } from "#/lib/log.ts";
import { sleep } from "#/lib/timer.ts";

type Settings = {
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly password?: string | undefined;
  readonly keyPrefix: string;
  readonly timeoutMs: number;
};

const CLOSE_MS = 100;
const LOADING_RETRY_MS = 500;
const PREFIX = /^[\w.:-]*$/u;

function completePrefix(prefix: string) {
  if (!PREFIX.test(prefix)) {
    throw new Error("A Redis key prefix has only A-Z a-z 0-9 . _ - :");
  }
  return prefix === "" || prefix.endsWith(":") ? prefix : `${prefix}:`;
}

export function openRedis({
  name,
  host,
  port,
  password,
  keyPrefix: prefix,
  timeoutMs,
}: Settings) {
  const keyPrefix = completePrefix(prefix);
  const silentMs = 2 * timeoutMs;
  const client = new Redis({
    host,
    port,
    ...(password !== undefined && { password }),
    keyPrefix,
    commandTimeout: timeoutMs,
    connectTimeout: silentMs,
    socketTimeout: silentMs,
    disconnectTimeout: CLOSE_MS,
    maxLoadingRetryTime: Math.min(timeoutMs, LOADING_RETRY_MS),
    maintNotifications: "disabled",
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 1,
  });
  client.on("error", (error: Error) =>
    log.error("Redis failed", { client: name, error }),
  );
  const done = new AbortController();
  const opened = Promise.race([
    once(client, "ready", { signal: done.signal }),
    sleep(timeoutMs, done.signal),
  ])
    .catch(() => undefined)
    .finally(() => done.abort());
  const close = createOnce(() => {
    done.abort();
    client.disconnect();
  });
  return {
    keyPrefix,
    run: async <T>(command: (redis: Redis) => Promise<T>) => {
      await opened;
      return command(client);
    },
    close: () => close(),
  };
}
