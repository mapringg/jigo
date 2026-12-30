import { once } from "node:events";

import { Redis } from "ioredis";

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
  const client = new Redis({
    host,
    port,
    ...(password !== undefined && { password }),
    keyPrefix,
    commandTimeout: timeoutMs,
    enableOfflineQueue: false,
    autoResendUnfulfilledCommands: false,
    maxRetriesPerRequest: 1,
  });
  client.on("error", (error: Error) =>
    log.error("Redis failed", { client: name, error }),
  );
  const opened = Promise.race([
    once(client, "ready").catch(() => undefined),
    sleep(timeoutMs),
  ]);
  return {
    keyPrefix,
    run: async <T>(command: (redis: Redis) => Promise<T>) => {
      await opened;
      return command(client);
    },
    close: () => client.disconnect(),
  };
}
