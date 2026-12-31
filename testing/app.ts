import { realpathSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";

import { answerOf, said, TIMEOUT } from "./app-answers.ts";
import {
  contextOf,
  copiesIn,
  keepData,
  namesInCopies,
  partsOf,
  portsInCopies,
  startedIn,
} from "./app-copies.ts";
import {
  isLeft,
  isRunning,
  openAddresses,
  startProcess,
  stopProcesses,
} from "./app-processes.ts";
import type { Process } from "./app-processes.ts";
import { folderOf, programOf } from "./app-programs.ts";
import type { Program } from "./app-programs.ts";
import { isBusy, runsOf } from "./app-state.ts";
import type { AppRun } from "./app-state.ts";
import type {
  AppSettings,
  Asked,
  Commands,
  CommandSettings,
  Options,
  Report,
} from "./app-types.ts";
import { reservePorts } from "./ports.ts";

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

const BUILD_TIMEOUT = 600_000;
const logOf = ({ artifactDir }: AppRun) =>
  path.join(artifactDir, "launcher.log");
export function runApp<Port extends string>(
  settings: AppSettings<Port>,
): Promise<void>;
export async function runApp({
  root: givenRoot,
  ports: wantedPorts,
  services,
  options: ownOptions = {},
  apps,
  usual = Object.keys(apps ?? {}),
  copies = [],
  prepare = () => ({}),
  cleanup = () => [],
  checks = () => [],
  describe = () => ({}),
  args,
}: AppSettings) {
  const root = realpathSync(givenRoot);
  const runs = runsOf(root);
  const late: string[] = [];
  const options: Options = {
    ...ownOptions,
    dev: { type: "boolean" },
    ...(copies.length > 0 && { copies: { type: "string" } }),
  };

  function serviceOf(run: AppRun, name: string) {
    const { base, copy } = partsOf(name);
    const service = services[base];
    if (service === undefined) {
      throw new Error(`There is no service ${name}.`);
    }
    const { dev } = run.options;
    const program = programOf(
      service(contextOf(run, copy)),
      run.ports[name],
      dev === true,
    );
    return copy === 1 ? program : { ...program, build: undefined };
  }

  async function isReady(
    run: AppRun,
    name: string,
    { service, wait }: { service: Program; wait?: number },
  ) {
    const found = await answerOf({
      service,
      port: run.ports[name],
      log: logOf(run),
      wait,
    });
    if (found.isLate) {
      late.push(name);
    }
    return found;
  }

  function summaryOf(run: AppRun, copy: number) {
    const context = contextOf(run, copy);
    const { origins = {}, ...more } = describe(context);
    const own = Object.fromEntries(
      startedIn(run, copy).map((name) => [name, context.at(name)] as const),
    );
    return { origins: { ...own, ...origins }, ...more };
  }

  function summary(run: AppRun) {
    const all = copiesIn(run);
    return {
      ...summaryOf(run, 1),
      artifactDir: run.artifactDir,
      ...(all.length > 1 && {
        copies: all.map((copy) => summaryOf(run, copy)),
      }),
    };
  }

  async function ownChecks(run: AppRun) {
    const found = await Promise.all(
      copiesIn(run).map(async (copy) => {
        const list = await checks(contextOf(run, copy));
        return copy === 1
          ? list
          : list.map((check) => ({
              ...check,
              name: `copy ${copy}: ${check.name}`,
            }));
      }),
    );
    return found.flat();
  }

  async function checksOf(run: AppRun) {
    const answered = run.names.map(async (name) => {
      const service = serviceOf(run, name);
      const { ok, detail } = await isReady(run, name, { service });
      return { name, service, ready: { ok, detail } };
    });
    const [ready, more] = await Promise.all([
      Promise.all(answered),
      ownChecks(run),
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

  async function start(run: AppRun, name: string, service: Program) {
    const cwd = folderOf(root, name, service.cwd);
    const { build, env, inherit = [] } = service;
    if (build !== undefined) {
      await start(run, `${name} build`, {
        cwd: path.relative(root, cwd),
        env,
        inherit,
        command: build,
        ready: () => true,
        exits: true,
        timeout: BUILD_TIMEOUT,
      });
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
    let reason = "no answer in time";
    for (;;) {
      const isAlive = isRunning(run.services[name]);
      const wait = deadline - Date.now();
      const answer = await isReady(run, name, { service, wait });
      reason = answer.isLate ? reason : answer.detail;
      const isOn = exits ? hasPassed() : isAlive;
      if (answer.ok && isOn) {
        return;
      }
      if (Date.now() > deadline || !(isAlive || isOn)) {
        throw new Error(`${name} did not start: ${reason}. Read ${log}.`);
      }
      await sleep(200);
    }
  }

  async function cleanUp(run: AppRun) {
    const left = [];
    for (const copy of copiesIn(run)) {
      left.push(...(await cleanup(contextOf(run, copy))));
    }
    return left;
  }

  async function startCopy(run: AppRun, copy: number) {
    await prepare(contextOf(run, copy), (data) => {
      keepData(run, copy, data);
      runs.save(run);
    });
    for (const name of run.names.filter((one) => partsOf(one).copy === copy)) {
      await start(run, name, serviceOf(run, name));
    }
  }

  async function startCopies(run: AppRun) {
    const [first, ...rest] = copiesIn(run);
    await startCopy(run, first ?? 1);
    const others = await Promise.allSettled(
      rest.map(async (copy) => startCopy(run, copy)),
    );
    for (const other of others) {
      if (other.status === "rejected") {
        throw other.reason;
      }
    }
  }

  async function stop(run: AppRun) {
    await stopProcesses(Object.values(run.services));
    const left = Object.entries(run.services).filter(([, service]) =>
      isLeft(service),
    );
    const leftRunning = [
      ...left.map(([name, { pid }]) => `${name} (process group ${pid})`),
      ...(await cleanUp(run)),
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
      Object.assign(
        run.ports,
        await reservePorts(portsInCopies(wantedPorts, copies, run)),
      );
      await startCopies(run);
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
    const names = namesInCopies(namesFor(asked), copies, {
      options: given,
    });
    const wanted = { names, options: given, ports: {} };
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
