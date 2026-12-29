import { execFile, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const AGENT = /^(?:AGENT|AI_AGENT|ANTIGRAVITY|CLAUDE|CODEX|CURSOR|GEMINI|OPENCODE|AMP_)/u;
const LOOPBACK = /^(?:127\.[\d.]+|\[::1\]|\[::ffff:127\.[\d.]+\])$/u;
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

export const identityOf = process.platform === "linux" ? startedOnLinux : startedElsewhere;

export const isRunning = ({ pid, identity } = {}) => Boolean(identity) && identityOf(pid) === identity;

function groupRuns(pid) {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function hasProcesses(service) {
  if (isRunning(service)) return true;
  return identityOf(service.pid) === "" && groupRuns(service.pid);
}

export async function startProcess({ command, cwd, env = {}, inherit = true, log }) {
  const { PATH, HOME } = process.env;
  const inherited = inherit
    ? Object.fromEntries(Object.entries(process.env).filter(([name]) => !AGENT.test(name)))
    : { PATH, HOME };
  const [file, ...args] = command.map(String);
  const output = openSync(log, "a");
  try {
    const child = spawn(file, args, {
      cwd,
      env: { ...inherited, ...env },
      detached: true,
      stdio: ["ignore", output, output],
    });
    await once(child, "spawn");
    child.unref();
    return { pid: child.pid, identity: identityOf(child.pid) };
  } finally {
    closeSync(output);
  }
}

function signal(services, name) {
  for (const service of services.filter(hasProcesses)) {
    try {
      process.kill(-service.pid, name);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

export async function stopProcesses(services) {
  for (const [name, wait] of [
    ["SIGTERM", 10_000],
    ["SIGKILL", 2000],
  ]) {
    signal(services, name);
    const deadline = Date.now() + wait;
    while (services.some(hasProcesses) && Date.now() < deadline) await sleep(50);
  }
}

async function listeners() {
  if (process.platform === "linux") {
    const { stdout } = await run("ss", ["-ltnpH"]);
    return stdout.split("\n").flatMap((line) =>
      [...line.matchAll(/pid=(\d+)/gu)].map(([, pid]) => ({ pid: Number(pid), address: line.trim().split(/\s+/u)[3] })),
    );
  }
  const { stdout } = await run("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN"]);
  return stdout.split("\n").slice(1).filter(Boolean).map((line) => {
    const fields = line.trim().split(/\s+/u);
    return { pid: Number(fields[1]), address: fields[8] };
  });
}

export async function openAddresses() {
  const [{ stdout }, listening] = await Promise.all([run("ps", ["-A", "-o", "pid=,pgid="]), listeners()]);
  const groups = new Map(stdout.trim().split("\n").map((line) => line.trim().split(/\s+/u).map(Number)));
  return ({ pid, port }) => {
    const own = [...new Set(listening.filter((one) => groups.get(one.pid) === pid).map(({ address }) => address))];
    const open = own.filter((address) => !LOOPBACK.test(address.slice(0, address.lastIndexOf(":"))));
    if (open.length > 0) return { ok: false, detail: `open to the network: ${open.join(", ")}` };
    return own.some((address) => address.endsWith(`:${port}`))
      ? { ok: true, detail: own.join(", ") }
      : { ok: false, detail: `nothing listens on port ${port}` };
  };
}
