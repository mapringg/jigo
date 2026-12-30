import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { format } from "node:util";

import { onTestFinished, test as base, vi } from "vitest";

import { env } from "#/env.ts";

type Moment = string | number | Date;

export function clock(at: Moment) {
  onTestFinished(() => void vi.useRealTimers());
  vi.setSystemTime(at);
  if (Date.now() !== new Date(at).getTime()) {
    throw new Error(
      `The clock did not go to ${String(at)}. Write a valid date, and name "Date" in toFake if this test fakes timers.`,
    );
  }
}

export function stubEnv(settings: Partial<typeof env>) {
  const before = new Map(Object.entries(env));
  onTestFinished(() => {
    for (const name of Object.keys(settings)) {
      Reflect.deleteProperty(env, name);
      if (before.has(name)) {
        Object.assign(env, { [name]: before.get(name) });
      }
    }
  });
  Object.assign(env, settings);
}

const partsOf = (said: unknown): unknown[] =>
  Array.isArray(said) ? said : [said];

function record(channel: string) {
  const lines: string[] = [];
  const read = (said: unknown) => void lines.push(format(...partsOf(said)));
  subscribe(channel, read);
  onTestFinished(() => void unsubscribe(channel, read));
  return lines;
}

export const recordErrors = () => record("console.error");

export const recordLog = () => record("console.log");

export type Shared = {
  now: Moment;
  clock: typeof clock;
  stubEnv: typeof stubEnv;
  recordErrors: typeof recordErrors;
  recordLog: typeof recordLog;
};

export const test = base.extend<Shared>({
  now: "2026-01-01T00:00:00Z",
  clock: [
    async ({ now }, provide) => {
      clock(now);
      await provide(clock);
    },
    { auto: true },
  ],
  stubEnv: async ({ clock: _set }, provide) => provide(stubEnv),
  recordErrors: async ({ clock: _set }, provide) => provide(recordErrors),
  recordLog: async ({ clock: _set }, provide) => provide(recordLog),
});
