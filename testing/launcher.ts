import { spawn } from "node:child_process";
import { once } from "node:events";
import { globSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";

import { isObject } from "./values.ts";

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

export type DoorOptions = {
  readonly script?: string;
  readonly origin?: string;
  readonly port: number;
  readonly home?: string;
};

type Schema<Value> = { readonly parse: (value: unknown) => Value };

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

async function run(
  script: string,
  args: readonly string[],
  signal?: AbortSignal,
) {
  const child = spawn(process.execPath, [script, ...args], {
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

function failure(args: readonly string[], stdout: string) {
  return new Error(
    `The verify launcher's ${args.join(" ")} failed: ${stdout.trim() || "its reason is above"}`,
  );
}

function parse(args: readonly string[], stdout: string) {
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

async function status(script: string, signal?: AbortSignal) {
  const { stdout } = await run(script, ["status"], signal);
  return parse(["status"], stdout);
}

async function stop(script: string) {
  const { stdout, code } = await run(script, ["down"]);
  if (code !== 0) {
    throw failure(["down"], stdout);
  }
}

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
      try {
        const { stdout, code } = await run(script, up, signal);
        if (code !== 0 || parse(up, stdout).ok !== true) {
          throw failure(up, stdout);
        }
        yield {};
      } finally {
        await stop(script);
      }
    },
  };
}

export async function serveDoor({
  script = findLauncher(),
  origin = "signedIn",
  port,
  home = "/",
}: DoorOptions) {
  const { ok, origins } = await status(script);
  const signedIn = isObject(origins) ? origins[origin] : undefined;
  if (typeof signedIn !== "string") {
    throw new TypeError(
      `The verify launcher is not up with a ${origin} origin`,
    );
  }
  if (ok !== true) {
    throw new Error(
      "The verify launcher is up, but something is wrong. Run its doctor command.",
    );
  }
  const door = createServer(({ url = "/" }, response) => {
    response.writeHead(307, {
      location: `${signedIn}${url === "/" ? home : url}`,
    });
    response.end();
  });
  door.listen(port, "127.0.0.1");
  await once(door, "listening");
}
