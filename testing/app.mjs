import { appendFileSync, existsSync, realpathSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual, parseArgs } from "node:util";

import { isLeft, isRunning, openAddresses, startProcess, stopProcesses } from "./app-processes.mjs";
import { isBusy, runsOf } from "./app-state.mjs";
import { reservePorts } from "./ports.mjs";

const COMMANDS = ["up", "status", "doctor", "down"];
const TIMEOUT = 180_000;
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

function said(error, log) {
  if (error.stderr === undefined && error.spawnargs === undefined) return error.message;
  const command = basename(String(error.path ?? error.cmd ?? "a command").split(" ")[0]);
  const failed = `${command} failed (${error.status ?? error.code})`;
  if (log === undefined) return `${failed}.`;
  appendFileSync(log, `${error.message}\n${error.stderr ?? ""}\n`, { mode: 0o600 });
  return `${failed}. Read ${log}.`;
}

export async function runCommands(commands, { options = {}, apps = [], args = process.argv.slice(2) } = {}) {
  try {
    const { command, ...asked } = parse(args, options, apps);
    const report = await commands[command](asked);
    print(report);
    process.exitCode = report.ok || (command === "status" && report.status === "down") ? 0 : 1;
  } catch (error) {
    print({ ok: false, status: "failed", error: said(error) });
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

async function saysReady({ ready }, log) {
  try {
    const ok = Boolean(await ready());
    return { ok, detail: ok ? "ready" : "not ready" };
  } catch (error) {
    return { ok: false, detail: said(error, log) };
  }
}

const LATE = { ok: false, detail: "no answer in time" };
const isFolder = (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;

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
}) {
  const root = realpathSync(givenRoot);
  const runs = runsOf(root);

  const contextOf = (run) => ({ ...run, at: (name) => at(run.ports[name]) });
  const serviceOf = (run, name) => services[name](contextOf(run));
  const late = [];

  async function isReady(run, name, service, wait = service.timeout ?? TIMEOUT) {
    const asked = service.ready === undefined ? answers(service, run.ports[name]) : saysReady(service, logOf(run));
    const timer = new AbortController();
    const found = await Promise.race([asked, sleep(Math.max(wait, 1), LATE, { signal: timer.signal })]);
    timer.abort();
    if (found === LATE) late.push(name);
    return found;
  }

  const logOf = ({ artifactDir }) => join(artifactDir, "launcher.log");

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
    const answered = run.names.map((name) => isReady(run, name, serviceOf(run, name)));
    const [ready, more] = await Promise.all([Promise.all(answered), checks(contextOf(run))]);
    const openOf = await openAddresses();
    const own = run.names.map((name, index) => {
      const service = serviceOf(run, name);
      const { pid } = run.services[name] ?? {};
      const port = run.ports[name];
      const alive = isRunning(run.services[name]);
      const detail = pid === undefined ? "not started" : `pid ${pid}`;
      return [
        ...(service.exits ? [] : [{ name: `${name} runs`, ok: alive, detail }]),
        { name: `${name} answers`, ...ready[index] },
        ...(alive ? [{ name: `${name} is open to this machine only`, ...openOf(pid, port) }] : []),
      ];
    });
    return [...own.flat(), ...more];
  }

  async function report(run, extra = {}) {
    const found = await checksOf(run);
    const ok = found.every((check) => check.ok);
    return { ok, status: ok ? "up" : "broken", ...summary(run), ...extra, checks: found };
  }

  async function start(run, name, service) {
    const own = join(root, "apps", name);
    const standard = existsSync(own) ? own : root;
    const cwd = service.cwd === undefined ? standard : join(root, service.cwd);
    if (!isFolder(cwd)) throw new Error(`${name} did not start: there is no folder ${service.cwd}.`);
    await service.before?.();
    const log = join(run.artifactDir, `${name}.log`);
    const { command, env, inherit, timeout = TIMEOUT } = service;
    const keep = (started) => {
      run.services[name] = { ...started, exits: service.exits === true };
      runs.save(run);
    };
    const { hasStarted, hasPassed } = await startProcess({ command, env, inherit, log, keep, cwd, timeout });
    if (!hasStarted) throw new Error(`${name} did not start. Read ${log}.`);
    const deadline = Date.now() + timeout;
    for (;;) {
      const alive = isRunning(run.services[name]);
      const { ok, detail } = await isReady(run, name, service, deadline - Date.now());
      const isOn = service.exits ? hasPassed() : alive;
      if (ok && isOn) return;
      if (Date.now() > deadline || !(alive || isOn)) throw new Error(`${name} did not start: ${detail}. Read ${log}.`);
      await sleep(200);
    }
  }

  async function stop(run) {
    await stopProcesses(Object.values(run.services));
    const left = Object.entries(run.services).filter(([, service]) => isLeft(service));
    const leftRunning = [...left.map(([name, { pid }]) => `${name} (process group ${pid})`), ...(await cleanup(contextOf(run)))];
    if (leftRunning.length === 0) runs.forget();
    else runs.release(run);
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
      runs.release({ ...run, isReady: true });
      return result;
    } catch (error) {
      const reason = said(error, logOf(run));
      const leftRunning = await stop(run);
      return { ok: false, status: "failed", error: reason, artifactDir, leftRunning };
    }
  }

  function namesFor(asked) {
    if (apps === undefined) return Object.keys(services);
    return [...new Set((asked.length > 0 ? asked : usual).flatMap((app) => apps[app]))];
  }

  async function up({ asked, options: given }) {
    const odd = [...Object.keys(services), ...Object.keys(wantedPorts)].find((name) => name in {});
    if (odd !== undefined) throw new Error(`Give the service ${odd} another name. JavaScript uses this one itself.`);
    const wanted = { names: namesFor(asked), options: given, ports: {} };
    const { run, whole, broken } = runs.claim(wanted);
    if (run !== undefined) return startAll(run);
    if (broken !== undefined) {
      const leftRunning = await stop(broken);
      if (leftRunning.length > 0) throw new Error(`Still running from the last run: ${leftRunning.join(", ")}.`);
      return up({ asked, options: given });
    }
    if (!isDeepStrictEqual([whole.names, whole.options], [wanted.names, wanted.options]))
      throw new Error("This checkout is up with other apps or options. Run down first.");
    return report(whole, { notes: ["It was already up."] });
  }

  async function status() {
    const run = runs.read();
    if (run === undefined) return DOWN;
    if (run.isReady) return report(run);
    const { artifactDir } = run;
    const busy = run.isStopping ? "stopping" : "starting";
    return { ok: false, status: isBusy(run) ? busy : "broken", artifactDir };
  }

  async function doctor() {
    const result = await status();
    return result.status === "down" ? { ...result, error: "Nothing is up. Run up first." } : result;
  }

  async function down() {
    const run = runs.claimToStop();
    if (run === undefined) return { ...DOWN, ok: true, leftRunning: [] };
    const leftRunning = await stop(run);
    const ok = leftRunning.length === 0;
    return { ok, status: ok ? "down" : "broken", artifactDir: run.artifactDir, leftRunning };
  }

  await runCommands({ up, status, doctor, down }, { options, apps: Object.keys(apps ?? {}), ...(args && { args }) });
  if (late.length > 0) {
    await new Promise((done) => process.stdout.write("", done));
    process.exit();
  }
}
