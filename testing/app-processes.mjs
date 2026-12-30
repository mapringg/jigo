import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const BASICS = /^(?:PATH|HOME|USER|SHELL|TMPDIR|LANG|LC_ALL|TERM|CI|XDG_(?:CACHE|CONFIG|DATA|STATE)_HOME|XDG_RUNTIME_DIR)$/u;
const LOOPBACK = /^(?:127\.[\d.]+|\[::1\]|\[::ffff:127\.[\d.]+\])$/u;
const LARGE = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 };
const HOLDER = join(import.meta.dirname, "app-holder.mjs");
const BARE = process.versions.bun === undefined ? [] : ["--no-env-file"];
const isLinux = process.platform === "linux";
const run = promisify(execFile);

function startedOnLinux(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[0] === "Z" ? "" : fields[19];
  } catch {
    return "";
  }
}

function startedElsewhere(pid) {
  const { stdout } = spawnSync("ps", ["-o", "stat=,lstart=", "-p", String(pid)], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C", TZ: "UTC" },
  });
  const [state = "", ...started] = stdout.trim().split(/\s+/u);
  return state.startsWith("Z") ? "" : started.join(" ");
}

export const identityOf = isLinux ? startedOnLinux : startedElsewhere;

export const isRunning = ({ pid, identity } = {}) => Boolean(identity) && identityOf(pid) === identity;

function hasLostHolder({ pid }) {
  if (!pid || identityOf(pid) !== "") return false;
  const { stdout } = spawnSync("ps", ["-A", "-o", "pgid=,stat="], LARGE);
  return stdout.split("\n").some((line) => {
    const [group, state = "Z"] = line.trim().split(/\s+/u);
    return Number(group) === pid && !state.startsWith("Z");
  });
}

export const isLeft = (service) => isRunning(service) || hasLostHolder(service);

export async function startProcess({ command, cwd, env = {}, inherit = [], log, keep, timeout = 180_000 }) {
  if (!Array.isArray(inherit)) throw new TypeError('Give inherit as a list of names, such as ["JAVA_HOME"].');
  const names = new Set(inherit);
  const inherited = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => BASICS.test(name) || names.has(name)),
  );
  const output = openSync(log, "a", 0o600);
  try {
    const holder = spawn(process.execPath, [...BARE, HOLDER, cwd, ...command.map(String)], {
      cwd: dirname(HOLDER),
      env: { ...inherited, ...env },
      detached: true,
      stdio: ["pipe", output, output, "pipe"],
    });
    await once(holder, "spawn");
    holder.stdin.on("error", () => {});
    try {
      keep({ pid: holder.pid, identity: identityOf(holder.pid) });
    } catch (error) {
      holder.stdin.destroy();
      throw error;
    }
    holder.stdin.end("go");
    const report = holder.stdio[3];
    const hasStarted = await Promise.race([
      once(report, "data").then(() => true),
      once(report, "close").then(() => false),
      once(holder, "exit").then(() => false),
      sleep(timeout, false, { ref: false }),
    ]);
    report.destroy();
    holder.unref();
    return { hasStarted, hasPassed: () => holder.exitCode === 0 };
  } finally {
    closeSync(output);
  }
}

export async function stopProcesses(services) {
  for (const [name, wait] of [
    ["SIGTERM", 10_000],
    ["SIGKILL", 2000],
  ]) {
    for (const service of services.filter(isRunning)) {
      try {
        process.kill(-service.pid, name);
      } catch (error) {
        if (error.code !== "ESRCH") throw error;
      }
    }
    const deadline = Date.now() + wait;
    while (services.some(isRunning) && Date.now() < deadline) await sleep(50);
  }
}

function onLinux(line) {
  const address = line.trim().split(/\s+/u)[3];
  const pids = [...line.matchAll(/pid=(\d+)/gu)].map(([, pid]) => Number(pid));
  return (pids.length > 0 ? pids : [undefined]).map((pid) => ({ pid, address }));
}

function elsewhere(line) {
  const fields = line.trim().split(/\s+/u);
  return [{ pid: Number(fields[1]), address: fields[8] }];
}

async function listeners() {
  const { stdout } = isLinux
    ? await run("ss", ["-ltnpH"], LARGE)
    : await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"], LARGE);
  const lines = stdout.split("\n").filter(Boolean);
  return isLinux ? lines.flatMap(onLinux) : lines.slice(1).flatMap(elsewhere);
}

export async function openAddresses() {
  const [{ stdout }, listening] = await Promise.all([run("ps", ["-A", "-o", "pid=,pgid="], LARGE), listeners()]);
  const groups = new Map(stdout.trim().split("\n").map((line) => line.trim().split(/\s+/u).map(Number)));
  return (holder, port) => {
    const own = listening.filter(({ pid }) => groups.get(pid) === holder);
    const addresses = [...new Set(own.map(({ address }) => address))];
    const open = addresses.filter((address) => !LOOPBACK.test(address.slice(0, address.lastIndexOf(":"))));
    if (open.length > 0) return { ok: false, detail: `open to the network: ${open.join(", ")}` };
    if (port === undefined) return { ok: true, detail: addresses.join(", ") || "no port" };
    const onPort = listening.filter(({ address }) => address.endsWith(`:${port}`));
    if (onPort.some(({ pid }) => groups.get(pid) !== holder))
      return { ok: false, detail: `another program listens on port ${port} too` };
    return onPort.length > 0
      ? { ok: true, detail: addresses.join(", ") }
      : { ok: false, detail: `nothing listens on port ${port}` };
  };
}
