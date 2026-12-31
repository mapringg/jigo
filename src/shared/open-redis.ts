import { Redis } from "ioredis";

import { createOnce } from "#/lib/create-once.ts";
import { log } from "#/lib/log.ts";
import { sleep } from "#/lib/timer.ts";

type Wait = ReturnType<typeof waitAtMost>;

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
const COMES_BACK_MS = 250;
const FIRST_RETRY_MS = 25;
const MAX_RETRY_MS = 2000;
const PREFIX = /^[\w.:-]*$/u;

function completePrefix(prefix: string) {
  if (!PREFIX.test(prefix)) {
    throw new Error("A Redis key prefix has only A-Z a-z 0-9 . _ - :");
  }
  return prefix === "" || prefix.endsWith(":") ? prefix : `${prefix}:`;
}

const retryStrategy = (attempt: number) =>
  Math.min(FIRST_RETRY_MS * 2 ** (attempt - 1), MAX_RETRY_MS);

function waitAtMost(ms: number, closed: AbortSignal) {
  const done = new AbortController();
  const signal = AbortSignal.any([closed, done.signal]);
  return {
    over: sleep(ms, signal).catch(() => undefined),
    end: () => done.abort(),
  };
}

function connectionOf(client: Redis, timeoutMs: number) {
  const closed = new AbortController();
  const state = {
    hasOpened: false,
    wait: waitAtMost(timeoutMs, closed.signal) as Wait | undefined,
  };
  const waitForReturn = async () => {
    state.wait ??= waitAtMost(
      Math.min(timeoutMs, COMES_BACK_MS),
      closed.signal,
    );
    await state.wait.over;
  };
  client.on("ready", () => {
    state.hasOpened = true;
    state.wait?.end();
    state.wait = undefined;
  });
  client.on("close", () => void waitForReturn());
  client.on("error", () => {
    if (!state.hasOpened) {
      state.wait?.end();
    }
  });
  return {
    settled: async () => {
      if (client.status !== "ready" || !client.stream.writable) {
        await waitForReturn();
      }
    },
    close: createOnce(() => {
      closed.abort();
      client.disconnect();
    }),
  };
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
    maxRetriesPerRequest: 0,
    retryStrategy,
  });
  client.on("error", (error: Error) =>
    log.error("Redis failed", { client: name, error }),
  );
  const connection = connectionOf(client, timeoutMs);
  return {
    keyPrefix,
    run: async <T>(command: (redis: Redis) => Promise<T>) => {
      await connection.settled();
      return command(client);
    },
    close: () => connection.close(),
  };
}
