import { realpathSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";

import { HERE } from "../values.ts";
import { answerOf, said, TIMEOUT } from "./answers.ts";
import { runCommands } from "./commands.ts";
import {
  contextOf,
  copiesIn,
  keepData,
  namesInCopies,
  partsOf,
  portsInCopies,
  startedIn,
} from "./copies.ts";
import {
  AT_THE_END,
  browserNote,
  hintsOf,
  LEFT,
  NOT_ANOTHER_WAY,
  SETTINGS,
} from "./notes.ts";
import { reservePorts } from "./ports.ts";
import {
  isLeft,
  isRunning,
  membersOf,
  openAddresses,
  startProcess,
  stopProcesses,
} from "./processes.ts";
import type { Process } from "./processes.ts";
import { folderOf, programOf } from "./programs.ts";
import type { Program } from "./programs.ts";
import { isBusy, runsOf } from "./state.ts";
import type { AppRun } from "./state.ts";
import type { AppSettings, Asked, Options, Report } from "./types.ts";

export type { SignedIn } from "../fakes/signed-in.ts";
export type {
  Answers,
  AppSettings,
  Asked,
  Check,
  Commands,
  CommandSettings,
  Options,
  Report,
  Run,
  Service,
} from "./types.ts";

export const API_DOOR = path.join(
  import.meta.dirname,
  "../../tools/fakes/api-door.ts",
);

const DOWN = {
  ok: false,
  status: "down",
  origins: {},
  artifactDir: null,
} as const;

const BUILD_TIMEOUT = 600_000;
const logOf = ({ artifactDir }: AppRun) =>
  path.join(artifactDir, "launcher.log");

function keepOwnCallsHere() {
  const { no_proxy: lower = "", NO_PROXY: upper = "" } = process.env;
  const names = [lower || upper, HERE].filter(Boolean).join(",");
  Object.assign(process.env, { no_proxy: names, NO_PROXY: names });
}

export function runApp<Port extends string, Name extends string>(
  settings: AppSettings<Port, Name>,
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
  keepOwnCallsHere();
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
    const program = programOf(service(contextOf(run, copy)), {
      name,
      port: run.ports[name],
      isDev: dev === true,
    });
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
    return { checks: [...own, ...more], programs: ready };
  }

  async function report(run: AppRun, news: readonly string[] = []) {
    const { checks: found, programs } = await checksOf(run);
    const ok = found.every((check) => check.ok);
    const { notes: given = [], ...shown } = summary(run);
    const hints = ok
      ? [...hintsOf(run, programs), ...browserNote(runs.session, shown.origins)]
      : [NOT_ANOTHER_WAY];
    const notes = [...news, ...given, ...hints];
    return {
      ok,
      status: ok ? ("up" as const) : ("broken" as const),
      ...shown,
      ...(notes.length > 0 && { notes }),
      checks: found,
    };
  }

  function keepMembers(run: AppRun, name: string) {
    const held = run.services[name];
    if (held !== undefined) {
      run.services[name] = { ...held, members: membersOf(held) };
      runs.save(run);
    }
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
      throw new Error(`${name} did not start. Read ${log}. ${SETTINGS}`);
    }
    const deadline = Date.now() + timeout;
    let reason = "no answer in time";
    for (;;) {
      const isAlive = isRunning(run.services[name]);
      const wait = deadline - Date.now();
      const answer = await isReady(run, name, { service, wait });
      const isOn = exits ? !isAlive && (await hasPassed()) : isAlive;
      const ended = isAlive ? "it did not finish in time" : "it stopped";
      const now = answer.ok && !isOn ? ended : answer.detail;
      reason = answer.isLate ? reason : now;
      if (answer.ok && isOn) {
        keepMembers(run, name);
        return;
      }
      if (Date.now() > deadline || !(isAlive || isOn)) {
        throw new Error(
          `${name} did not start: ${reason}. Read ${log}. ${SETTINGS}`,
        );
      }
      await sleep(200);
    }
  }

  async function cleanUpCopy(run: AppRun, copy: number) {
    try {
      return await cleanup(contextOf(run, copy));
    } catch (error) {
      return [`the data of copy ${copy} (${said(error, logOf(run))})`];
    }
  }

  async function cleanUp(run: AppRun) {
    const left: string[] = [];
    for (const copy of new Set(run.prepared)) {
      const found = await cleanUpCopy(run, copy);
      if (found.length === 0) {
        run.prepared.splice(run.prepared.indexOf(copy), 1);
        runs.save(run);
      }
      left.push(...found);
    }
    return left;
  }

  async function startCopy(run: AppRun, copy: number) {
    run.prepared.push(copy);
    runs.save(run);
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
      return { ...result, notes: [...(result.notes ?? []), AT_THE_END] };
    } catch (error) {
      const reason = said(error, logOf(run));
      const leftRunning = await stop(run);
      return {
        ok: false,
        status: "failed",
        error: reason,
        artifactDir,
        leftRunning,
        notes: [NOT_ANOTHER_WAY, ...(leftRunning.length > 0 ? [LEFT] : [])],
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
    const all = [...Object.keys(services), ...Object.keys(wantedPorts)];
    const odd = all.find((name) => name in {});
    if (odd !== undefined) {
      throw new Error(
        `Give ${odd} another name. JavaScript uses this one itself.`,
      );
    }
    const spaced = all.find((name) => /\s/u.test(name));
    if (spaced !== undefined) {
      throw new Error(`Give ${spaced} a name without spaces.`);
    }
    const copied = all.find((name) => partsOf(name).copy > 1);
    if (copied !== undefined) {
      throw new Error(
        `Give ${copied} a name without a number at the end. ${copied} is the name of a copy.`,
      );
    }
    const unknown = copies.find((name) => !all.includes(name));
    if (unknown !== undefined) {
      throw new Error(
        `Take ${unknown} out of copies, or add it to services or ports.`,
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
          `Still running from the last run: ${leftRunning.join(", ")}. ${LEFT}`,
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
    return report(run, ["It was already up."]);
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
    return isBusy(run)
      ? { ok: false, status: busy, artifactDir }
      : { ok: false, status: "broken", artifactDir, notes: [LEFT] };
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
      ...(!ok && { notes: [LEFT] }),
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
