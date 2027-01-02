import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";

import { failure, findLauncher, parse, status } from "./launcher-script.ts";
import { BUN, isObject, messageOf } from "./values.ts";

const GUARD = path.join(import.meta.dirname, "../testing/launcher-guard.ts");

export type LauncherServiceOptions = {
  readonly script?: string;
  readonly up?: readonly string[];
  readonly startupTimeout: number;
  readonly shutdownTimeout?: number;
};

export type LauncherService = {
  startupTimeout: number;
  shutdownTimeout: number;
  start: (context: {
    readonly signal: AbortSignal;
  }) => AsyncGenerator<Record<string, never>, void, undefined>;
};

type Schema<Value> = { readonly parse: (value: unknown) => Value };

async function askRunning(script: string) {
  const report = await status(script);
  if (report.status === "down") {
    throw new Error("The verify launcher is not up. Run its up command.");
  }
  if (report.ok !== true) {
    throw new Error(
      "The verify launcher is up, but something is wrong. Run its doctor command.",
    );
  }
  return report;
}

const answers = new Map<string, ReturnType<typeof askRunning>>();

export async function launcherStatus<Value>(
  schema: Schema<Value>,
  { script = findLauncher() }: { readonly script?: string } = {},
) {
  const asked = answers.get(script) ?? askRunning(script);
  answers.set(script, asked);
  try {
    return schema.parse(await asked);
  } catch (error) {
    answers.delete(script);
    throw error;
  }
}

function guarded(script: string, up: readonly string[]) {
  const guard = spawn(BUN, [GUARD, script, ...up], {
    detached: true,
    stdio: ["pipe", "pipe", "inherit"],
  });
  guard.on("error", (error) => console.error(messageOf(error)));
  guard.stdin.on("error", () => undefined);
  const lines = createInterface({ input: guard.stdout })[
    Symbol.asyncIterator
  ]();
  const answer = async (args: readonly string[]) => {
    const { value } = await lines.next();
    const found: unknown = JSON.parse(value ?? "null");
    const { stdout, code } = isObject(found) ? found : {};
    const said = typeof stdout === "string" ? stdout : "";
    if (code !== 0) {
      throw failure(args, said);
    }
    return said;
  };
  return { answer, leave: () => guard.stdin.end() };
}

export function launcherService({
  script = findLauncher(),
  up = ["up"],
  startupTimeout,
  shutdownTimeout = 60_000,
}: LauncherServiceOptions): LauncherService {
  return {
    startupTimeout,
    shutdownTimeout,
    async *start({ signal }) {
      const running = await status(script, signal);
      if (running.status !== "down") {
        throw new Error(
          "The verify launcher is already up, so its build or data may be old. Run its down command first.",
        );
      }
      signal.throwIfAborted();
      const { answer, leave } = guarded(script, up);
      signal.addEventListener("abort", leave);
      const reasons: string[] = [];
      try {
        const stdout = await answer(up).finally(() => signal.throwIfAborted());
        if (parse(up, stdout).ok !== true) {
          throw failure(up, stdout);
        }
        yield {};
      } catch (error) {
        reasons.push(messageOf(error));
        throw error;
      } finally {
        leave();
        await answer(["down"]).catch((error: unknown) => {
          throw new Error([...reasons, messageOf(error)].join("\n"));
        });
      }
    },
  };
}
