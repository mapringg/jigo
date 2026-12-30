import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { format } from "node:util";

import { onTestFinished, test as base, vi } from "vitest";

import { env } from "#/env.ts";

type Moment = string | number | Date;

type Settings = Partial<typeof env>;

function changer() {
  const before = new Map<string, unknown>();
  const change = (settings: Settings) => {
    for (const name of Object.keys(settings)) {
      if (!before.has(name)) {
        before.set(name, Reflect.get(env, name));
      }
    }
    Object.assign(env, settings);
  };
  const putBack = () => {
    for (const [name, value] of before) {
      Reflect.deleteProperty(env, name);
      if (value !== undefined) {
        Object.assign(env, { [name]: value });
      }
    }
  };
  return { change, putBack };
}

const running: { change?: (settings: Settings) => void } = {};

function keep() {
  const { change, putBack } = changer();
  running.change = change;
  onTestFinished(() => {
    vi.useRealTimers();
    putBack();
    delete running.change;
  });
}

function needsTest(helper: string) {
  if (!running.change) {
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

export function stubEnv(settings: Settings) {
  needsTest("stubEnv");
  running.change?.(settings);
}

const partsOf = (said: unknown): unknown[] =>
  Array.isArray(said) ? said : [said];

function record(channel: string) {
  const lines: string[] = [];
  const read = (said: unknown) => void lines.push(format(...partsOf(said)));
  onTestFinished(() => void unsubscribe(channel, read));
  subscribe(channel, read);
  return lines;
}

export const recordErrors = () => record("console.error");

export const recordLog = () => record("console.log");

export type Shared = {
  now: Moment;
  clock: typeof clock;
  stubEnv: typeof stubEnv;
  stubEnvForFile: (settings: Settings) => void;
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
  stubEnvForFile: [
    async ({}, provide) => {
      const { change, putBack } = changer();
      await provide(change);
      putBack();
    },
    { scope: "file" },
  ],
  recordErrors: async ({ clock: _set }, provide) => provide(recordErrors),
  recordLog: async ({ clock: _set }, provide) => provide(recordLog),
});
