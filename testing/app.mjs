import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";

import { isRunning, openAddresses, startProcess, stopProcesses } from "./app-processes.mjs";
import { isStarting, processesOf, runsOf } from "./app-state.mjs";
import { reservePorts } from "./ports.mjs";

const COMMANDS = ["up", "status", "doctor", "down"];
const DOWN = { ok: false, status: "down", origins: {}, artifactDir: null };

function usage(options, apps) {
  const flags = Object.entries(options).map(([name, { type }]) => ` [--${name}${type === "string" ? "=<value>" : ""}]`);
  const names = apps.length > 0 ? [` [${apps.join("|")} ...]`] : [];
  return `Usage: bun run app <up${[...names, ...flags].join("")} | status | doctor | down>`;
}

function parse(args, options, apps) {
  try {
    const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
    const [command = "", ...asked] = positionals;
    const extra = asked.length > 0 || Object.keys(values).length > 0;
    if (!COMMANDS.includes(command) || (extra && command !== "up") || asked.some((app) => !apps.includes(app)))
      throw new Error("unknown");
    return { command, asked, options: { ...values } };
  } catch {
    throw new Error(usage(options, apps));
  }
}

function print({ ok, status, origins = {}, artifactDir = null, ...more }) {
  console.log(JSON.stringify({ ok, status, origins, artifactDir, ...more }, null, 2));
}

export async function runCommands(commands, { options = {}, apps = [], args = process.argv.slice(2) } = {}) {
  try {
    const { command, ...asked } = parse(args, options, apps);
    const report = await commands[command](asked);
    print(report);
    process.exitCode = report.ok || (command === "status" && report.status === "down") ? 0 : 1;
  } catch (error) {
    print({ ok: false, status: "failed", error: error.message });
    process.exitCode = 1;
  }
}

const at = (port) => `http://localhost:${port}`;

async function answers({ health = "/", shows = "" }, port) {
  try {
    const response = await fetch(at(port) + health, { redirect: "manual", signal: AbortSignal.timeout(5000) });
    const text = await response.text();
    if (!response.ok) return { ok: false, detail: `HTTP ${response.status} from ${health}` };
    return text.includes(shows)
      ? { ok: true, detail: `HTTP ${response.status}` }
      : { ok: false, detail: `${health} does not show ${shows}` };
  } catch (error) {
    return { ok: false, detail: error.cause?.message ?? error.message };
  }
}

async function isReady(service, port) {
  if (service.ready === undefined) return answers(service, port);
  try {
    const ok = Boolean(await service.ready());
    return { ok, detail: ok ? "ready" : "not ready" };
  } catch (error) {
    return { ok: false, detail: error.message };
  }
}

export async function runApp({
  root,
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
}) {
  const runs = runsOf(root);

  const contextOf = (run) => ({ ...run, at: (name) => at(run.ports[name]) });
  const serviceOf = (run, name) => services[name](contextOf(run));

  function summary(run) {
    const { origins = {}, ...more } = describe(contextOf(run));
    const started = Object.keys(run.services).filter((name) => run.ports[name] !== undefined);
    return {
      origins: { ...Object.fromEntries(started.map((name) => [name, at(run.ports[name])])), ...origins },
      artifactDir: run.artifactDir,
      ...more,
    };
  }

  async function checksOf(run) {
    const openOf = await openAddresses();
    const own = run.names.map(async (name) => {
      const service = serviceOf(run, name);
      const { pid } = run.services[name] ?? {};
      const port = run.ports[name];
      const alive = isRunning(run.services[name]);
      const detail = pid === undefined ? "not started" : `pid ${pid}`;
      return [
        ...(service.exits ? [] : [{ name: `${name} runs`, ok: alive, detail }]),
        { name: `${name} answers`, ...(await isReady(service, port)) },
        ...(alive && port !== undefined ? [{ name: `${name} is open to this machine only`, ...openOf({ pid, port }) }] : []),
      ];
    });
    const [each, more] = await Promise.all([Promise.all(own), checks(contextOf(run))]);
    return [...each.flat(), ...more];
  }

  async function report(run, extra = {}) {
    const found = await checksOf(run);
    const ok = found.every((check) => check.ok);
    return { ok, status: ok ? "up" : "broken", ...summary(run), ...extra, checks: found };
  }

  async function start(run, name, service) {
    await service.before?.();
    const log = join(run.artifactDir, `${name}.log`);
    const own = join(root, "apps", name);
    const cwd = service.cwd === undefined ? own : join(root, service.cwd);
    const { command, env, inherit } = service;
    const started = await startProcess({ command, env, inherit, log, cwd: existsSync(cwd) ? cwd : root });
    run.services[name] = { ...started, exits: service.exits === true };
    runs.save(run);
    const deadline = Date.now() + (service.timeout ?? 180_000);
    for (;;) {
      const alive = isRunning(run.services[name]);
      const { ok, detail } = await isReady(service, run.ports[name]);
      if (ok && (alive || service.exits)) return;
      if (Date.now() > deadline || !alive) throw new Error(`${name} did not start: ${detail}. Read ${log}.`);
      await sleep(200);
    }
  }

  async function stop(run) {
    const services = Object.values(run.services);
    await stopProcesses(services);
    const left = processesOf(run).map(([name, { pid }]) => `${name} (pid ${pid})`);
    const leftRunning = [...left, ...(await cleanup(contextOf(run)))];
    if (leftRunning.length === 0) runs.forget(run);
    return leftRunning;
  }

  async function startAll(run) {
    const { artifactDir } = run;
    try {
      run.ports = await reservePorts(wantedPorts);
      await prepare(contextOf(run), (data) => {
        Object.assign(run.data, data);
        runs.save(run);
      });
      for (const name of run.names) await start(run, name, serviceOf(run, name));
      const result = await report(run);
      const wrong = result.checks.filter((check) => !check.ok);
      if (wrong.length > 0) throw new Error(wrong.map(({ name, detail }) => `${name}: ${detail}`).join("; "));
      delete run.launcher;
      run.isReady = true;
      runs.save(run);
      return result;
    } catch (error) {
      const leftRunning = await stop(run);
      return { ok: false, status: "failed", error: error.message, artifactDir, leftRunning };
    }
  }

  function namesFor(asked) {
    if (apps === undefined) return Object.keys(services);
    return [...new Set((asked.length > 0 ? asked : usual).flatMap((app) => apps[app]))];
  }

  async function up({ asked, options: given }) {
    const wanted = { names: namesFor(asked), options: given, ports: {} };
    const { run, old } = runs.claim(wanted);
    if (run !== undefined) return startAll(run);
    const isWhole = old.isReady && Object.values(old.services).every((service) => service.exits || isRunning(service));
    if (!isWhole) {
      const leftRunning = await stop(old);
      if (leftRunning.length > 0) throw new Error(`Still running from the last run: ${leftRunning.join(", ")}.`);
      return up({ asked, options: given });
    }
    if (!isDeepStrictEqual([old.names, old.options], [wanted.names, wanted.options]))
      throw new Error("This checkout is up with other apps or options. Run down first.");
    return report(old, { notes: ["It was already up."] });
  }

  async function status() {
    const run = runs.read();
    if (run === undefined) return DOWN;
    if (run.isReady) return report(run);
    const { artifactDir } = run;
    return { ok: false, status: isStarting(run) ? "starting" : "broken", artifactDir };
  }

  async function doctor() {
    const result = await status();
    return result.status === "down" ? { ...result, error: "Nothing is up. Run up first." } : result;
  }

  async function down() {
    const run = runs.read();
    if (run === undefined) return { ...DOWN, ok: true, leftRunning: [] };
    if (isStarting(run)) throw new Error("An up is still starting. Run down when it is done.");
    const leftRunning = await stop(run);
    const ok = leftRunning.length === 0;
    return { ok, status: ok ? "down" : "broken", artifactDir: run.artifactDir, leftRunning };
  }

  await runCommands({ up, status, doctor, down }, { options, apps: Object.keys(apps ?? {}), ...(args && { args }) });
}
