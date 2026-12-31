import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { format } from "node:util";

import { onTestFinished, test as base, vi } from "vitest";

import { env } from "#/env.ts";

type Moment = string | number | Date;

type Env = typeof env;

type Settings = {
  [Name in keyof Env]?: Partial<Pick<Env, Name>> extends Pick<Env, Name>
    ? Env[Name] | undefined
    : Env[Name];
};

const real = new Map<string, unknown>();
const forFile = new Map<string, unknown>();
const forTest = new Map<string, unknown>();
const running = { isTest: false };

function show(name: string) {
  const from = [forTest, forFile, real].find((values) => values.has(name));
  const value = from?.get(name);
  if (value === undefined) {
    Reflect.deleteProperty(env, name);
  } else {
    Object.assign(env, { [name]: value });
  }
}

function change(values: Map<string, unknown>, settings: Settings) {
  for (const [name, value] of Object.entries(settings)) {
    if (!real.has(name)) {
      real.set(name, Reflect.get(env, name));
    }
    values.set(name, value);
    show(name);
  }
}

function putBack(values: Map<string, unknown>) {
  const names = [...values.keys()];
  values.clear();
  for (const name of names) {
    show(name);
    if (!forTest.has(name) && !forFile.has(name)) {
      real.delete(name);
    }
  }
}

function keep() {
  running.isTest = true;
  onTestFinished(() => {
    vi.useRealTimers();
    putBack(forTest);
    running.isTest = false;
  });
}

function needsTest(helper: string) {
  if (!running.isTest) {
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
  change(forTest, settings);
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
      await provide((settings) => {
        change(forFile, settings);
      });
      putBack(forFile);
    },
    { scope: "file" },
  ],
  recordErrors: async ({ clock: _set }, provide) => provide(recordErrors),
  recordLog: async ({ clock: _set }, provide) => provide(recordLog),
});
