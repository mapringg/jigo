import { appendFileSync, existsSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";

import {
  isLeft,
  isRunning,
  openAddresses,
  startProcess,
  stopProcesses,
} from "./app-processes.ts";
import type { Process } from "./app-processes.ts";
import { isBusy, runsOf } from "./app-state.ts";
import type { AppRun } from "./app-state.ts";
import type {
  AppSettings,
  Asked,
  Commands,
  CommandSettings,
  Options,
  Report,
  Service,
} from "./app-types.ts";
import { reservePorts } from "./ports.ts";
import { isObject, messageOf, textOf } from "./values.ts";

export type {
  AppSettings,
  Asked,
  Check,
  Commands,
  CommandSettings,
  Options,
  Report,
  Run,
  Service,
} from "./app-types.ts";

const COMMANDS = ["up", "status", "doctor", "down"] as const;
const TIMEOUT = 180_000;
const DOWN = {
  ok: false,
  status: "down",
  origins: {},
  artifactDir: null,
} as const;

function usage(options: Options, apps: readonly string[]) {
  const flags = Object.entries(options).map(
    ([name, { type }]) => ` [--${name}${type === "string" ? "=<value>" : ""}]`,
  );
  const names = apps.length > 0 ? [` [${apps.join("|")} ...]`] : [];
  return `Usage: bun run app <up${[...names, ...flags].join("")} | status | doctor | down>`;
}

function parse(
  args: readonly string[],
  options: Options,
  apps: readonly string[],
) {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      options,
      allowPositionals: true,
    });
    const [name, ...asked] = positionals;
    const command = COMMANDS.find((known) => known === name);
    const isPlain = asked.length === 0 && Object.keys(values).length === 0;
    if (
      command !== undefined &&
      (isPlain || command === "up") &&
      asked.every((app) => apps.includes(app))
    ) {
      const given = Object.entries(values).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, value] as const],
      );
      return { command, asked, options: Object.fromEntries(given) };
    }
  } catch {
    throw new Error(usage(options, apps));
  }
  throw new Error(usage(options, apps));
}

function print({
  ok,
  status,
  origins = {},
  artifactDir = null,
  ...more
}: Report) {
  console.log(
    JSON.stringify({ ok, status, origins, artifactDir, ...more }, null, 2),
  );
}

function said(error: unknown, log?: string) {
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

export async function runCommands(
  commands: Commands,
  {
    options = {},
    apps = [],
    args = process.argv.slice(2),
  }: CommandSettings = {},
) {
  try {
    const { command, ...asked } = parse(args, options, apps);
    const report = await commands[command](asked);
    print(report);
    process.exitCode =
      report.ok || (command === "status" && report.status === "down") ? 0 : 1;
  } catch (error) {
    print({ ok: false, status: "failed", error: said(error) });
    process.exitCode = 1;
  }
}

const at = (port: number | undefined) => `http://localhost:${port}`;

type Answer = { readonly ok: boolean; readonly detail: string };

async function answers(
  { health = "/", shows = "" }: Service,
  port: number | undefined,
): Promise<Answer> {
  try {
    const response = await fetch(at(port) + health, {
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
  ready: NonNullable<Service["ready"]>,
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
const isFolder = (name: string) =>
  statSync(name, { throwIfNoEntry: false })?.isDirectory() === true;
const logOf = ({ artifactDir }: AppRun) =>
  path.join(artifactDir, "launcher.log");
const contextOf = (run: AppRun) => ({
  ...run,
  at: (name: string) => at(run.ports[name]),
});

export function runApp<Port extends string>(
  settings: AppSettings<Port>,
): Promise<void>;
export async function runApp({
  root: givenRoot,
  ports: wantedPorts,
  services,
  options = {},
  apps,
  usual = Object.keys(apps ?? {}),
  prepare = () => ({}),
  cleanup = () => [],
  checks = () => [],
  describe = () => ({}),
  args,
}: AppSettings) {
  const root = realpathSync(givenRoot);
  const runs = runsOf(root);
  const late: string[] = [];

  function serviceOf(run: AppRun, name: string) {
    const service = services[name];
    if (service === undefined) {
      throw new Error(`There is no service ${name}.`);
    }
    return service(contextOf(run));
  }

  async function isReady(
    run: AppRun,
    name: string,
    {
      service,
      wait = service.timeout ?? TIMEOUT,
    }: {
      service: Service;
      wait?: number;
    },
  ) {
    const { ready } = service;
    const asked =
      ready === undefined
        ? answers(service, run.ports[name])
        : saysReady(ready, logOf(run));
    const timer = new AbortController();
    const found = await Promise.race([
      asked,
      sleep(Math.max(wait, 1), LATE, { signal: timer.signal }),
    ]);
    timer.abort();
    if (found === LATE) {
      late.push(name);
    }
    return found;
  }

  function summary(run: AppRun) {
    const { origins = {}, ...more } = describe(contextOf(run));
    const started = Object.keys(run.services).filter(
      (name) => run.ports[name] !== undefined,
    );
    const own = Object.fromEntries(
      started.map((name) => [name, at(run.ports[name])]),
    );
    return {
      origins: { ...own, ...origins },
      artifactDir: run.artifactDir,
      ...more,
    };
  }

  async function checksOf(run: AppRun) {
    const answered = run.names.map(async (name) => {
      const service = serviceOf(run, name);
      return { name, service, ready: await isReady(run, name, { service }) };
    });
    const [ready, more] = await Promise.all([
      Promise.all(answered),
      checks(contextOf(run)),
    ]);
    const openOf = await openAddresses();
    const own = ready.flatMap(({ name, service, ready: found }) => {
      const held = run.services[name];
      const isAlive = isRunning(held);
      const detail = held === undefined ? "not started" : `pid ${held.pid}`;
      return [
        ...(service.exits === true
          ? []
          : [{ name: `${name} runs`, ok: isAlive, detail }]),
        { name: `${name} answers`, ...found },
        ...(held !== undefined && isAlive
          ? [
              {
                name: `${name} is open to this machine only`,
                ...openOf(held.pid, run.ports[name]),
              },
            ]
          : []),
      ];
    });
    return [...own, ...more];
  }

  async function report(run: AppRun, extra: Pick<Report, "notes"> = {}) {
    const found = await checksOf(run);
    const ok = found.every((check) => check.ok);
    return {
      ok,
      status: ok ? ("up" as const) : ("broken" as const),
      ...summary(run),
      ...extra,
      checks: found,
    };
  }

  function folderOf(name: string, cwd: string | undefined) {
    if (cwd !== undefined) {
      return path.join(root, cwd);
    }
    const own = path.join(root, "apps", name);
    return existsSync(own) ? own : root;
  }

  async function start(run: AppRun, name: string, service: Service) {
    const cwd = folderOf(name, service.cwd);
    if (!isFolder(cwd)) {
      throw new Error(
        `${name} did not start: there is no folder ${service.cwd}.`,
      );
    }
    await service.before?.();
    const log = path.join(run.artifactDir, `${name}.log`);
    const { timeout = TIMEOUT, exits = false } = service;
    const keep = (started: Process) => {
      run.services[name] = { ...started, exits };
      runs.save(run);
    };
    const { hasStarted, hasPassed } = await startProcess({
      ...service,
      log,
      keep,
      cwd,
      timeout,
    });
    if (!hasStarted) {
      throw new Error(`${name} did not start. Read ${log}.`);
    }
    const deadline = Date.now() + timeout;
    for (;;) {
      const isAlive = isRunning(run.services[name]);
      const wait = deadline - Date.now();
      const { ok, detail } = await isReady(run, name, { service, wait });
      const isOn = exits ? hasPassed() : isAlive;
      if (ok && isOn) {
        return;
      }
      if (Date.now() > deadline || !(isAlive || isOn)) {
        throw new Error(`${name} did not start: ${detail}. Read ${log}.`);
      }
      await sleep(200);
    }
  }

  async function stop(run: AppRun) {
    await stopProcesses(Object.values(run.services));
    const left = Object.entries(run.services).filter(([, service]) =>
      isLeft(service),
    );
    const leftRunning = [
      ...left.map(([name, { pid }]) => `${name} (process group ${pid})`),
      ...(await cleanup(contextOf(run))),
    ];
    if (leftRunning.length === 0) {
      runs.forget();
    } else {
      runs.release(run);
    }
    return leftRunning;
  }

  async function startAll(run: AppRun): Promise<Report> {
    const { artifactDir } = run;
    try {
      Object.assign(run.ports, await reservePorts(wantedPorts));
      await prepare(contextOf(run), (data) => {
        Object.assign(run.data, data);
        runs.save(run);
      });
      for (const name of run.names) {
        await start(run, name, serviceOf(run, name));
      }
      const result = await report(run);
      const wrong = result.checks.filter((check) => !check.ok);
      if (wrong.length > 0) {
        throw new Error(
          wrong.map(({ name, detail }) => `${name}: ${detail}`).join("; "),
        );
      }
      runs.release({ ...run, isReady: true });
      return result;
    } catch (error) {
      const reason = said(error, logOf(run));
      const leftRunning = await stop(run);
      return {
        ok: false,
        status: "failed",
        error: reason,
        artifactDir,
        leftRunning,
      };
    }
  }

  function namesFor(asked: readonly string[]) {
    if (apps === undefined) {
      return Object.keys(services);
    }
    const chosen = asked.length > 0 ? asked : usual;
    const names = chosen.flatMap((app) => {
      const found = apps[app];
      if (found === undefined) {
        throw new Error(`Add ${app} to apps, or take it out of usual.`);
      }
      return found;
    });
    return [...new Set(names)];
  }

  async function up({ asked, options: given }: Asked): Promise<Report> {
    const odd = [...Object.keys(services), ...Object.keys(wantedPorts)].find(
      (name) => name in {},
    );
    if (odd !== undefined) {
      throw new Error(
        `Give the service ${odd} another name. JavaScript uses this one itself.`,
      );
    }
    const wanted = { names: namesFor(asked), options: given, ports: {} };
    const { state, run } = runs.claim(wanted);
    if (state === "new") {
      return startAll(run);
    }
    if (state === "broken") {
      const leftRunning = await stop(run);
      if (leftRunning.length > 0) {
        throw new Error(
          `Still running from the last run: ${leftRunning.join(", ")}.`,
        );
      }
      return up({ asked, options: given });
    }
    if (
      !isDeepStrictEqual(
        [run.names, run.options],
        [wanted.names, wanted.options],
      )
    ) {
      throw new Error(
        "This checkout is up with other apps or options. Run down first.",
      );
    }
    return report(run, { notes: ["It was already up."] });
  }

  async function status(): Promise<Report> {
    const run = runs.read();
    if (run === undefined) {
      return DOWN;
    }
    if (run.isReady === true) {
      return report(run);
    }
    const { artifactDir } = run;
    const busy = run.isStopping === true ? "stopping" : "starting";
    return { ok: false, status: isBusy(run) ? busy : "broken", artifactDir };
  }

  async function doctor() {
    const result = await status();
    return result.status === "down"
      ? { ...result, error: "Nothing is up. Run up first." }
      : result;
  }

  async function down(): Promise<Report> {
    const run = runs.claimToStop();
    if (run === undefined) {
      return { ...DOWN, ok: true, leftRunning: [] };
    }
    const leftRunning = await stop(run);
    const ok = leftRunning.length === 0;
    return {
      ok,
      status: ok ? "down" : "broken",
      artifactDir: run.artifactDir,
      leftRunning,
    };
  }

  await runCommands(
    { up, status, doctor, down },
    {
      options,
      apps: Object.keys(apps ?? {}),
      ...(args === undefined ? {} : { args }),
    },
  );
  if (late.length > 0) {
    const printed = Promise.withResolvers<undefined>();
    process.stdout.write("", () => printed.resolve(undefined));
    await printed.promise;
    process.exit();
  }
}
