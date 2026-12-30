import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { format } from "node:util";

import { onTestFinished, test as base, vi } from "vitest";

import { env } from "#/env.ts";

type Moment = string | number | Date;

const kept: { env?: typeof env } = {};

function keep() {
  const before = { ...env };
  kept.env = before;
  onTestFinished(() => {
    vi.useRealTimers();
    for (const name of Object.keys(env)) {
      Reflect.deleteProperty(env, name);
    }
    Object.assign(env, before);
    delete kept.env;
  });
}

function needsTest(helper: string) {
  if (!kept.env) {
    throw new Error(
      `Call ${helper} while a test from #/lib/test.fixture.ts runs, so that the change ends with it.`,
    );
  }
}

export function clock(at: Moment) {
  needsTest("clock");
  vi.setSystemTime(at);
  if (Date.now() !== new Date(at).getTime()) {
    throw new Error(
      `The clock did not go to ${String(at)}. Write a valid date, and name "Date" in toFake if this test fakes timers.`,
    );
  }
}

export function stubEnv(settings: Partial<typeof env>) {
  needsTest("stubEnv");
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
      keep();
      clock(now);
      await provide(clock);
    },
    { auto: true },
  ],
  stubEnv: async ({ clock: _set }, provide) => provide(stubEnv),
  recordErrors: async ({ clock: _set }, provide) => provide(recordErrors),
  recordLog: async ({ clock: _set }, provide) => provide(recordLog),
});
