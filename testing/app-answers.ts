import { appendFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { addressOf } from "./app-copies.ts";
import type { Program } from "./app-programs.ts";
import { isObject, messageOf, textOf } from "./values.ts";

export const TIMEOUT = 180_000;

export function said(error: unknown, log?: string) {
  if (
    !isObject(error) ||
    (error.stderr === undefined && error.spawnargs === undefined)
  ) {
    return messageOf(error);
  }
  const command = textOf(error.path ?? error.cmd) || "a command";
  const [program = ""] = command.split(" ");
  const failed = `${path.basename(program)} failed (${textOf(error.status ?? error.code) || "no code"})`;
  if (log === undefined) {
    return `${failed}.`;
  }
  appendFileSync(log, `${messageOf(error)}\n${textOf(error.stderr)}\n`, {
    mode: 0o600,
  });
  return `${failed}. Read ${log}.`;
}

type Answer = { readonly ok: boolean; readonly detail: string };

async function answers(
  { health = "/", shows = "" }: Program,
  port: number | undefined,
): Promise<Answer> {
  try {
    const response = await fetch(addressOf(port) + health, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
    });
    const text = await response.text();
    if (!response.ok) {
      return { ok: false, detail: `HTTP ${response.status} from ${health}` };
    }
    return text.includes(shows)
      ? { ok: true, detail: `HTTP ${response.status}` }
      : { ok: false, detail: `${health} does not show ${shows}` };
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    return { ok: false, detail: messageOf(cause ?? error) };
  }
}

async function saysReady(
  ready: NonNullable<Program["ready"]>,
  log: string,
): Promise<Answer> {
  try {
    const answer: unknown = await ready();
    const ok = Boolean(answer);
    return { ok, detail: ok ? "ready" : "not ready" };
  } catch (error) {
    return { ok: false, detail: said(error, log) };
  }
}

const LATE: Answer = { ok: false, detail: "no answer in time" };
export async function answerOf({
  service,
  port,
  log,
  wait = service.timeout ?? TIMEOUT,
}: {
  readonly service: Program;
  readonly port: number | undefined;
  readonly log: string;
  readonly wait?: number | undefined;
}) {
  const { ready } = service;
  const timer = new AbortController();
  const found = await Promise.race([
    ready === undefined ? answers(service, port) : saysReady(ready, log),
    sleep(Math.max(wait, 1), LATE, { signal: timer.signal }),
  ]);
  timer.abort();
  return { ...found, isLate: found === LATE };
}
