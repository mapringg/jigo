import { spawn } from "node:child_process";
import { globSync } from "node:fs";
import path from "node:path";
import { text } from "node:stream/consumers";

import { BUN, isObject } from "./values.ts";

const SCRIPT = ".claude/skills/verify-*/scripts/app.{ts,mjs}";

export function findLauncher(start = process.cwd()): string {
  const from = path.resolve(start);
  const [script, other] = globSync(SCRIPT, { cwd: from });
  if (script !== undefined && other === undefined) {
    return path.join(from, script);
  }
  const above = path.dirname(from);
  if (script !== undefined || above === from) {
    throw new Error(
      `Keep one launcher at ${SCRIPT}. ${script === undefined ? "There is none" : "There are more"}.`,
    );
  }
  return findLauncher(above);
}

export async function run(
  script: string,
  args: readonly string[],
  signal?: AbortSignal,
) {
  const child = spawn(BUN, [script, ...args], {
    signal,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const closed = Promise.withResolvers<undefined>();
  const errors: Error[] = [];
  child.once("error", (error) => errors.push(error));
  child.once("close", () => closed.resolve(undefined));
  const [stdout] = await Promise.all([text(child.stdout), closed.promise]);
  const [error] = errors;
  if (error !== undefined) {
    throw error;
  }
  return { stdout, code: child.exitCode };
}

export function failure(args: readonly string[], stdout: string) {
  return new Error(
    `The verify launcher's ${args.join(" ")} failed: ${stdout.trim() || "its reason is above"}`,
  );
}

export function parse(args: readonly string[], stdout: string) {
  try {
    const report: unknown = JSON.parse(stdout);
    if (isObject(report)) {
      return report;
    }
  } catch {
    throw failure(args, stdout);
  }
  throw failure(args, stdout);
}

export async function status(script: string, signal?: AbortSignal) {
  const { stdout } = await run(script, ["status"], signal);
  return parse(["status"], stdout);
}

export async function stop(script: string) {
  const { stdout, code } = await run(script, ["down"]);
  if (code !== 0) {
    throw failure(["down"], stdout);
  }
}
