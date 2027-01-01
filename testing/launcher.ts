import {
  failure,
  findLauncher,
  parse,
  run,
  status,
  stop,
} from "./launcher-script.ts";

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
