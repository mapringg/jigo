import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import { codeOf, isObject } from "../values.ts";
import type { Service, Words } from "./types.ts";

const BASICS =
  /^(?:PATH|HOME|USER|SHELL|TMPDIR|LANG|LC_ALL|TERM|CI|XDG_(?:CACHE|CONFIG|DATA|STATE)_HOME|XDG_RUNTIME_DIR)$/u;
const LOOPBACK = /^(?:127\.[\d.]+|\[::1\]|\[::ffff:127\.[\d.]+\])$/u;
const LARGE = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 } as const;
const HOLDER = path.join(
  import.meta.dirname,
  `../launcher/holder${path.extname(import.meta.filename)}`,
);
const BARE = "bun" in process.versions ? ["--no-env-file"] : [];
const NO_ENV_FILE = "--no-env-file";
const isLinux = process.platform === "linux";
const run = promisify(execFile);

export type Process = { readonly pid: number; readonly identity: string };
export type Held = Process & { readonly members?: readonly Process[] };

type Start = Pick<Service, "env" | "inherit" | "timeout"> & {
  readonly command: Words;
  readonly cwd: string;
  readonly log: string;
  readonly keep: (started: Process) => void;
};

function startedOnLinux(pid: number) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" ? "" : (fields[19] ?? "");
  } catch {
    return "";
  }
}

function startedElsewhere(pid: number) {
  const { stdout } = spawnSync(
    "ps",
    ["-o", "stat=,lstart=", "-p", String(pid)],
    {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
    },
  );
  const [state = "", ...started] = stdout.trim().split(/\s+/u);
  return state.startsWith("Z") ? "" : started.join(" ");
}

export const identityOf = isLinux ? startedOnLinux : startedElsewhere;

export const isRunning = (held?: Process) =>
  held !== undefined &&
  held.identity !== "" &&
  identityOf(held.pid) === held.identity;

function pidsIn(group: number) {
  const { stdout } = spawnSync("ps", ["-A", "-o", "pid=,pgid=,stat="], LARGE);
  return stdout.split("\n").flatMap((line) => {
    const [pid, own, state = "Z"] = line.trim().split(/\s+/u);
    return Number(own) === group && !state.startsWith("Z") ? [Number(pid)] : [];
  });
}

function isOurs(held: Held) {
  if (isRunning(held)) {
    return true;
  }
  const known = held.members?.filter((member) => isRunning(member)) ?? [];
  if (known.length === 0) {
    return false;
  }
  const pids = pidsIn(held.pid);
  return known.some(({ pid }) => pids.includes(pid));
}

export function membersOf(held: Held): Process[] {
  const members = pidsIn(held.pid)
    .map((pid) => ({ pid, identity: identityOf(pid) }))
    .filter(({ identity }) => identity !== "");
  return isOurs(held) ? members : [];
}

const hasLostHolder = ({ pid }: Process) =>
  pid > 0 && identityOf(pid) === "" && pidsIn(pid).length > 0;

export const isLeft = (held: Process) => isRunning(held) || hasLostHolder(held);

export async function startProcess({
  command,
  cwd,
  env = {},
  inherit = [],
  log,
  keep,
  timeout = 180_000,
}: Start) {
  if (!Array.isArray(inherit)) {
    throw new TypeError(
      'Give inherit as a list of names, such as ["JAVA_HOME"].',
    );
  }
  const names = new Set(inherit);
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => BASICS.test(name) || names.has(name),
    ),
  );
  const own = Object.fromEntries(
    Object.entries<string | number | undefined>(env).map(([name, value]) => [
      name,
      value === undefined ? undefined : String(value),
    ]),
  );
  const output = openSync(log, "a", 0o600);
  try {
    const holder = spawn(
      process.execPath,
      [...BARE, HOLDER, cwd, ...command.map(String)],
      {
        cwd: path.dirname(HOLDER),
        env: {
          JIGO_RUN: "1",
          ASTRO_TELEMETRY_DISABLED: "1",
          ...inherited,
          ...own,
          BUN_OPTIONS:
            `${NO_ENV_FILE} ${own.BUN_OPTIONS ?? inherited.BUN_OPTIONS ?? ""}`.trim(),
        },
        detached: true,
        stdio: ["pipe", output, output, "pipe"],
      },
    );
    await once(holder, "spawn");
    const { pid, stdin } = holder;
    const report = holder.stdio.at(3);
    if (pid === undefined || stdin === null || !report) {
      throw new Error("The program that starts the service has no pipes.");
    }
    stdin.on("error", () => undefined);
    try {
      keep({ pid, identity: identityOf(pid) });
    } catch (error) {
      stdin.destroy();
      throw error;
    }
    stdin.end("go");
    const hasStarted = await Promise.race([
      once(report, "data").then(() => true),
      once(report, "close").then(() => false),
      once(holder, "exit").then(() => false),
      sleep(timeout, false, { ref: false }),
    ]);
    report.destroy();
    holder.unref();
    const hasPassed = async () => {
      if (holder.exitCode === null && holder.signalCode === null) {
        holder.ref();
        await once(holder, "exit");
      }
      return holder.exitCode === 0;
    };
    return { hasStarted, hasPassed };
  } finally {
    closeSync(output);
  }
}

export async function stopProcesses(services: readonly Held[]) {
  const ours = services
    .filter((service) => isOurs(service))
    .map((service) => ({ ...service, members: membersOf(service) }));
  for (const [name, wait] of [
    ["SIGTERM", 10_000],
    ["SIGKILL", 2000],
  ] as const) {
    for (const { pid } of ours.filter((service) => isOurs(service))) {
      try {
        process.kill(-pid, name);
      } catch (error) {
        if (!["ESRCH", "EPERM"].includes(String(codeOf(error)))) {
          throw error;
        }
      }
    }
    const deadline = Date.now() + wait;
    while (ours.some((service) => isOurs(service)) && Date.now() < deadline) {
      await sleep(50);
    }
  }
}

type Listener = { readonly pid: number | undefined; readonly address: string };

function onLinux(line: string): Listener[] {
  const address = line.trim().split(/\s+/u)[3] ?? "";
  const pids = [...line.matchAll(/pid=(?<pid>\d+)/gu)].map(({ groups }) =>
    Number(groups?.pid),
  );
  return (pids.length > 0 ? pids : [undefined]).map((pid) => ({
    pid,
    address,
  }));
}

function elsewhere(line: string): Listener[] {
  const fields = line.trim().split(/\s+/u);
  return [{ pid: Number(fields[1]), address: fields[8] ?? "" }];
}

export function orNothing(error: unknown) {
  const { code, stdout, stderr } = isObject(error) ? error : {};
  if (code === 1 && stdout === "" && stderr === "") {
    return { stdout };
  }
  throw error;
}

async function listeners() {
  const { stdout } = isLinux
    ? await run("ss", ["-ltnpH"], LARGE)
    : await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], LARGE).catch(
        orNothing,
      );
  const lines = stdout.split("\n").filter(Boolean);
  return isLinux
    ? lines.flatMap((line) => onLinux(line))
    : lines.slice(1).flatMap((line) => elsewhere(line));
}

export async function openAddresses() {
  const [{ stdout }, listening] = await Promise.all([
    run("ps", ["-A", "-o", "pid=,pgid="], LARGE),
    listeners(),
  ]);
  const groups = new Map<number | undefined, number>();
  for (const line of stdout.trim().split("\n")) {
    const [pid, group] = line.trim().split(/\s+/u);
    groups.set(Number(pid), Number(group));
  }
  return (holder: number, port: number | undefined) => {
    const own = listening.filter(({ pid }) => groups.get(pid) === holder);
    const addresses = [...new Set(own.map(({ address }) => address))];
    const open = addresses.filter(
      (address) => !LOOPBACK.test(address.slice(0, address.lastIndexOf(":"))),
    );
    if (open.length > 0) {
      return { ok: false, detail: `open to the network: ${open.join(", ")}` };
    }
    if (port === undefined) {
      return { ok: true, detail: addresses.join(", ") || "no port" };
    }
    const onPort = listening.filter(({ address }) =>
      address.endsWith(`:${port}`),
    );
    if (onPort.some(({ pid }) => groups.get(pid) !== holder)) {
      return {
        ok: false,
        detail: `another program listens on port ${port} too`,
      };
    }
    return onPort.length > 0
      ? { ok: true, detail: addresses.join(", ") }
      : { ok: false, detail: `nothing listens on port ${port}` };
  };
}
