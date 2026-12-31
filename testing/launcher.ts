import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";

import { isObject } from "./values.ts";

export type LauncherServiceOptions = {
  readonly script: string;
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
  readonly script: string;
  readonly origin?: string;
  readonly port: number;
  readonly home?: string;
};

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

export function launcherService({
  script,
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
  script,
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
