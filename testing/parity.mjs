import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { inputsOf, listProblems, squash } from "../core/parity-list.mjs";
import { PROOF, proofHash } from "../core/parity-proof.mjs";
import { changes, compareControls, comparePart, partText, shownError } from "./parity-compare.mjs";

const unguardedSpawnSync = spawnSync;
const load = createRequire(import.meta.url);
const START_LIMIT = 600_000;
const READ_LIMIT = 120_000;
const OLDEST = [20, 6];
const KEPT = ["PATH", "HOME", "TMPDIR", "LANG", "TZ"];
const CONTROLS = "controls";
const DATA = new Set(["empty", "document", "iframe"]);
const FAILING = new Set(["different", "unreliable", "failed"]);
const VERDICTS = ["same", "accepted", "empty", "pending", ...FAILING];
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

const whose = (side) => (side === "runner" ? "the reading script" : `the ${side} app`);

function describe({ part, verdict, why, differences = [] }) {
  const lines = differences.flatMap(({ input, old, new: next }) =>
    changes(old, next).flatMap((change) => [
      `    old${input && ` ${input}`}: ${JSON.stringify(change.old)}`,
      `    new${input && ` ${input}`}: ${JSON.stringify(change.new)}`,
    ]),
  );
  return [`  ${part}: ${verdict}${why ? `, ${why}` : ""}`, ...lines].join("\n");
}

async function within(limit, name, work) {
  const timer = new AbortController();
  const late = sleep(limit, null, { signal: timer.signal }).then(() => {
    throw new Error(`${name} took longer than ${limit / 1000} seconds`);
  });
  try {
    return await Promise.race([work(), late]);
  } finally {
    timer.abort();
    late.catch(() => null);
  }
}

function checkedReading(item, side, reading, errors) {
  const extra = Object.keys(reading ?? {}).filter((key) => key !== "parts" && key !== "controls");
  if (extra.length > 0) throw new Error(`read must return { parts, controls }, not ${JSON.stringify(extra)}`);
  const wanted = Object.keys(item.parts).toSorted();
  const got = Object.keys(reading?.parts ?? {}).toSorted();
  if (wanted.join("\n") !== got.join("\n"))
    throw new Error(
      `read returned the parts ${JSON.stringify(got)} of the ${side} app, but the list has ${JSON.stringify(wanted)}`,
    );
  const parts = {};
  for (const part of got) {
    try {
      parts[part] = partText(reading.parts[part]);
    } catch (error) {
      throw new Error(`${part} of the ${side} app ${error.message}`, { cause: error });
    }
    const shown = shownError(reading.parts[part], errors);
    if (shown) throw new Error(`${part} of the ${side} app shows the error "${shown}"`);
  }
  if (!item.controls) {
    if (reading.controls) throw new Error("read returned controls, but only pages have them");
    return { parts, controls: [] };
  }
  const { controls } = reading;
  if (!Array.isArray(controls) || !controls.every((name) => typeof name === "string" && squash(name) !== ""))
    throw new Error(`read must return the controls it saw on the ${side} app's page, as an array of names`);
  return { parts, controls: controls.map(squash).toSorted() };
}

function eventLog(proof, { refused, failing }) {
  const file = join(proof, "events.log");
  let seen = 0;
  return () => {
    const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
    const fresh = lines.slice(seen).map((line) => JSON.parse(line));
    seen = lines.length;
    return fresh
      .filter((event) => !Object.hasOwn(refused, event.refused))
      .map((event) => ({ ...event, isNamed: Object.hasOwn(failing, `${event.method} ${event.path}`) }));
  };
}

function pathAt(address, from = "/") {
  const base = `http://localhost${from}`;
  return URL.canParse(address, base) ? new URL(address, base).pathname : null;
}

function nextMethod({ status, method }) {
  const isGet = (status === 303 && method !== "HEAD") || ([301, 302].includes(status) && method === "POST");
  return isGet ? "GET" : method;
}

function eventProblem(events, path, isPage) {
  const refused = events.find((event) => event.refused);
  if (refused) return `${whose(refused.side)} was refused ${refused.refused}`;
  const [, asked = "GET", address] = /^(?:([A-Z]+) )?(.*)$/.exec(path);
  const opened = new Set([`${asked} ${pathAt(address)}`]);
  const failed = events.find((event) => {
    if (event.side === "runner") return false;
    const isOpened = opened.has(`${event.method} ${event.path}`);
    if (event.status < 400) {
      if (isOpened) opened.add(`${nextMethod(event)} ${pathAt(event.location, event.path)}`);
      return false;
    }
    const isData = !isPage || DATA.has(event.use);
    return isOpened || (isData && !event.isNamed);
  });
  return failed ? `${whose(failed.side)} answered ${failed.status} to ${failed.method} ${failed.path}` : null;
}

async function readSide(item, input, name, context) {
  const { read, origins, now, browserArgs, events, errors } = context;
  const [label, paths] = input;
  let thrown = null;
  const reading = await within(READ_LIMIT, `reading ${item.id}`, () =>
    read({ side: name, item, input: label, path: paths[name], origin: origins[name], now, browserArgs }),
  ).catch((error) => {
    thrown = error;
  });
  const problem = eventProblem(events(), paths[name], Boolean(item.controls));
  if (problem) throw new Error(problem);
  if (thrown) throw thrown;
  return checkedReading(item, name, reading, errors);
}

function steady(item, first, second) {
  const moved = Object.keys(item.parts).filter((part) => first.parts[part] !== second.parts[part]);
  return first.controls.join("\n") === second.controls.join("\n") ? moved : [...moved, CONTROLS];
}

async function compareItem(item, context) {
  const readings = [];
  const failures = [];
  const unsteady = new Set();
  for (const input of inputsOf(item)) {
    try {
      const old = await readSide(item, input, "old", context);
      const next = await readSide(item, input, "new", context);
      const again = await readSide(item, input, "old", context);
      for (const part of steady(item, old, again)) unsteady.add(part);
      readings.push({ input: input[0], old, new: next });
    } catch (error) {
      failures.push({ part: `read ${input[0]}`.trim(), verdict: "failed", why: error.message });
    }
  }
  if (failures.length > 0) return failures;
  const compare = {};
  for (const [part, ids] of Object.entries(item.parts))
    compare[part] = () =>
      comparePart(
        readings.map(({ input, old, new: next }) => ({ input, old: old.parts[part], new: next.parts[part] })),
        ids.map((id) => ({ id, ...context.decisions[id] })),
      );
  if (item.controls)
    compare[CONTROLS] = () =>
      compareControls(
        item.controls,
        readings.map(({ input, old, new: next }) => ({ input, old: old.controls, new: next.controls })),
      );
  return Object.entries(compare).map(([part, result]) => ({
    part,
    ...(unsteady.has(part)
      ? { verdict: "unreliable", why: "the old app gave two different answers; fix the clock or the input" }
      : result()),
  }));
}

function checkNode(side, command, options) {
  const isNode = /^node(?:\.exe)?$/.test(basename(command));
  const { stdout } = unguardedSpawnSync(isNode ? command : "node", ["--version"], { ...options, encoding: "utf8" });
  const [, major, minor] = /^v(\d+)\.(\d+)/.exec(stdout ?? "") ?? [];
  if (major === undefined) throw new Error(`the ${side} app has no node to run with; put it on PATH in env`);
  if (Number(major) < OLDEST[0] || (Number(major) === OLDEST[0] && Number(minor) < OLDEST[1]))
    throw new Error(
      `the ${side} app would run on Node ${major}.${minor}, which is too old to guard; run it on Node ${OLDEST.join(".")} or later, with its PATH in env`,
    );
}

function launcher(children, logs) {
  const kept = Object.fromEntries(KEPT.filter((name) => process.env[name]).map((name) => [name, process.env[name]]));
  return (side, command, args = [], { cwd, env = {} } = {}) => {
    if (side !== "old" && side !== "new") throw new Error('launch needs the side "old" or "new" first');
    const settings = { ...kept, ...env };
    checkNode(side, command, { cwd, env: { ...settings, NODE_OPTIONS: "" } });
    const log = openSync(join(logs, `${side}.log`), "a");
    const child = spawn(command, args, {
      cwd,
      detached: true,
      stdio: ["ignore", log, log],
      env: { ...settings, JIGO_PARITY_SIDE: side },
    });
    closeSync(log);
    child.on("error", (error) => console.error(`  could not start ${command}: ${error.message}`));
    children.push(child);
    return child;
  };
}

function signal(child, name) {
  try {
    process.kill(-child.pid, name);
    return true;
  } catch {
    return false;
  }
}

async function stopAll(children) {
  const started = children.filter(({ pid }) => pid !== undefined);
  for (const child of started) signal(child, "SIGTERM");
  for (let waited = 0; waited < 5000 && started.some((child) => signal(child, 0)); waited += 100) await sleep(100);
  for (const child of started) signal(child, "SIGKILL");
}

function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function answers(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.once("connect", () => resolve(true)).once("error", () => resolve(false));
    socket.once("connect", () => socket.destroy());
  });
}

function provenHosts(proof, name) {
  return readdirSync(proof)
    .map((file) => ({ file, match: /^(\w+-\d+)-(\d+)-\d+-\d+\.port$/.exec(file) }))
    .filter(({ match }) => match?.[1] === name && isAlive(Number(match[2])))
    .map(({ file }) => readFileSync(join(proof, file), "utf8"));
}

async function originOf(app, side, proof) {
  const url = URL.canParse(app?.[side]) ? new URL(app[side]) : null;
  if (!url || !LOCAL.has(url.hostname))
    throw new Error(`start must return the ${side} app's origin on this machine, such as http://localhost:3000`);
  const hosts = url.hostname === "localhost" ? ["127.0.0.1", "::1"] : [url.hostname.replace(/^\[|\]$/g, "")];
  const port = Number(url.port);
  const serving = await Promise.all(hosts.map((host) => answers(host, port)));
  const proven = provenHosts(proof, `${side}-${port}`);
  const unproven = hosts.find((host, at) => serving[at] && !proven.includes(host));
  if (unproven)
    throw new Error(
      `the server at ${unproven} port ${port} did not prove that it refuses outside addresses; start the ${side} app with launch, as a Node process, on a port nothing else uses`,
    );
  if (!serving.includes(true)) throw new Error(`nothing answers at ${url.origin}, the ${side} app's origin`);
  return url.origin;
}

const HOSTS = "MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1 , EXCLUDE [::1]";

async function compareAll(list, items, { start, read }) {
  const proof = mkdtempSync(join(tmpdir(), "jigo-parity-"));
  const logs = mkdtempSync(join(tmpdir(), "jigo-parity-logs-"));
  const children = [];
  const now = new Date().toISOString();
  const outside = Object.keys(list.outside);
  process.once("exit", (code) => {
    for (const child of children) signal(child, "SIGKILL");
    rmSync(proof, { recursive: true, force: true });
    if (code === 0) rmSync(logs, { recursive: true, force: true });
    else console.error(`The apps' own output is in ${logs}.`);
  });
  for (const name of ["SIGHUP", "SIGINT", "SIGTERM"]) process.once(name, () => process.exit(130));
  Object.assign(process.env, {
    JIGO_PARITY_NOW: now,
    JIGO_PARITY_OUTSIDE: JSON.stringify(outside),
    JIGO_PARITY_PROOF: proof,
    JIGO_PARITY_SIDE: "runner",
  });
  load("./parity-guard.cjs");
  const events = eventLog(proof, list);
  const counts = Object.fromEntries(VERDICTS.map((verdict) => [verdict, 0]));
  const loose = [];
  try {
    const launch = launcher(children, logs);
    const app = await within(START_LIMIT, "start", () => start({ launch, now }));
    const origins = { old: await originOf(app, "old", proof), new: await originOf(app, "new", proof) };
    const browserArgs = [`--host-resolver-rules=${[HOSTS, ...outside.map((host) => `EXCLUDE ${host}`)].join(" , ")}`];
    loose.push(...events().filter((event) => event.refused));
    const context = { read, origins, now, browserArgs, events, errors: list.errors, decisions: list.decisions };
    for (const item of items) {
      const results = await compareItem(item, context);
      for (const { verdict } of results) counts[verdict] += 1;
      const lines = results.filter(({ verdict }) => verdict !== "same").map(describe);
      console.log([`${item.id}: ${lines.length === 0 ? "same" : ""}`.trim(), ...lines].join("\n"));
    }
    for (const side of ["old", "new"]) await originOf(app, side, proof);
    loose.push(...events().filter((event) => event.refused || event.status >= 500));
  } finally {
    await stopAll(children);
  }
  loose.push(...events().filter((event) => event.refused));
  const stray = new Set(loose.map((event) => eventProblem([event], "", true)).filter(Boolean));
  for (const problem of stray)
    console.log(`Outside any page, ${problem}; stop that, or name the address in parity.json.`);
  console.log(VERDICTS.map((verdict) => `${counts[verdict]} ${verdict}`).join(", "));
  const isFailed = stray.size > 0 || VERDICTS.some((verdict) => FAILING.has(verdict) && counts[verdict] > 0);
  return { code: isFailed ? 1 : 0, counts };
}

async function run(scripts, hooks, [id, ...extra]) {
  const list = JSON.parse(readFileSync(join(dirname(scripts), "parity.json"), "utf8"));
  const apis = list.apps?.filter?.((app) => list.items?.every?.((item) => item?.app !== app || !item?.controls)) ?? [];
  const problems = listProblems(list, { apis });
  if (problems.length > 0) throw new Error(`fix parity.json first:\n${problems.join("\n")}`);
  const ported = list.items.filter(({ status }) => status === "ported");
  const items = id === undefined ? ported : ported.filter((item) => item.id === id);
  if (extra.length > 0 || (id !== undefined && items.length === 0))
    throw new Error(
      `pass one ported item, or nothing for all: ${ported.map((item) => item.id).join(", ") || "none is ported yet"}`,
    );
  if (items.length === 0) {
    console.log("Nothing is ported yet, so nothing was compared.");
    return 0;
  }
  const dir = dirname(scripts);
  if (id !== undefined) return (await compareAll(list, items, hooks)).code;
  rmSync(join(dir, PROOF), { force: true });
  const checked = proofHash(dir, list);
  const { code, counts } = await compareAll(list, items, hooks);
  if (proofHash(dir, list) !== checked) throw new Error("the scripts changed during the run; run it again");
  if (code === 0) {
    const { same, accepted, empty, pending } = counts;
    const proof = { checked, same, accepted, empty, pending };
    writeFileSync(join(dir, PROOF), `${JSON.stringify(proof, null, 2)}\n`);
  }
  return code;
}

export async function runParity(scripts, hooks) {
  let code = 1;
  try {
    code = await run(scripts, hooks, process.argv.slice(2));
  } catch (error) {
    console.error(`parity stopped: ${error.message}`);
  }
  process.exit(code);
}
